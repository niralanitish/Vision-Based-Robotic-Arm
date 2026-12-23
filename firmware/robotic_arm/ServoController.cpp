#include "ServoController.h"
#include <Wire.h>
#include <math.h>
#include <initializer_list>

namespace {
bool logical(int joint, float value) {
  return isfinite(value) && value >= Logical::low[joint] && value <= Logical::high[joint];
}
}

void ServoController::begin() {
  if (!Board::physicalBuild || Board::outputEnable < 0) return;
  digitalWrite(Board::outputEnable, HIGH);
  pinMode(Board::outputEnable, OUTPUT);
}

bool ServoController::calibrated() const {
  if (!Board::physicalBuild || Board::sda < 0 || Board::scl < 0 || Board::outputEnable < 0 ||
      Board::sda == Board::scl || Board::sda == Board::outputEnable || Board::scl == Board::outputEnable ||
      Board::i2cAddress < 8 || Board::i2cAddress > 119 || Board::pwmFrequencyHz <= 0) return false;
  uint16_t channels = 0;
  for (int i = 0; i < Logical::count; i++) {
    const auto& c = Board::actuators[i];
    if (!c.verified || c.channel < 0 || c.channel > 15 || (channels & (1u << c.channel)) ||
        c.physicalMin >= c.physicalMax || (c.direction != 1 && c.direction != -1) ||
        c.minPulseUs <= 0 || c.minPulseUs >= c.maxPulseUs ||
        c.maxPulseUs >= 1000000.0f / Board::pwmFrequencyHz || !logical(i, c.alignedPose)) return false;
    channels |= 1u << c.channel;
    for (const float endpoint : {Logical::low[i], Logical::high[i]}) {
      const float physical = c.offset + c.direction * endpoint;
      if (!isfinite(physical) || physical < c.physicalMin || physical > c.physicalMax) return false;
    }
  }
  return true;
}

bool ServoController::arm(uint32_t now) {
  if (!calibrated() || armed_ || pwmHeld_ || fault_) return false;
  if (!Wire.begin(Board::sda, Board::scl)) return false;
  Wire.setTimeOut(15);
  if (!driver_.begin()) return false;
  driver_.setPWMFreq(Board::pwmFrequencyHz);
  for (int i = 0; i < Logical::count; ++i) target_[i] = estimate_[i] = Board::actuators[i].alignedPose;
  known_ = true;
  if (!emit()) { known_ = false; fault_ = "pwm_write_failed"; return false; }
  lastUpdate_ = lastWrite_ = now;
  armed_ = pwmHeld_ = true;
  digitalWrite(Board::outputEnable, LOW);
  return true;
}

bool ServoController::emit() {
  if (!Board::physicalBuild) return false;
  for (int i = 0; i < Logical::count; ++i) {
    const auto& c = Board::actuators[i];
    const float physical = c.offset + c.direction * estimate_[i];
    const float t = (physical - c.physicalMin) / (c.physicalMax - c.physicalMin);
    const float us = c.minPulseUs + t * (c.maxPulseUs - c.minPulseUs);
    const int counts = lroundf(us * Board::pwmFrequencyHz * 4096.0f / 1000000.0f);
    if (counts < 1 || counts > 4095 || driver_.setPWM(c.channel, 0, counts) != 0) return false;
  }
  return true;
}

void ServoController::stop(bool releaseTorque) {
  armed_ = moving_ = false;
  for (int i = 0; i < Logical::count; ++i) target_[i] = estimate_[i];
  if (Board::physicalBuild && releaseTorque && Board::outputEnable >= 0) {
    digitalWrite(Board::outputEnable, HIGH);
    pwmHeld_ = known_ = false;
  }
}

bool ServoController::setSpeed(float value) {
  if (!isfinite(value) || value < Logical::speedLow || value > Logical::speedHigh) return false;
  speed_ = value;
  return true;
}

bool ServoController::command(const float* requested, uint32_t now) {
  if (!armed_ || !known_ || moving_) return false;
  for (int i = 0; i < Logical::count; ++i) if (!logical(i, requested[i])) return false;
  for (int i = 0; i < Logical::count; ++i) {
    target_[i] = requested[i];
    moving_ |= target_[i] != estimate_[i];
  }
  lastUpdate_ = now;
  return true;
}

void ServoController::update(uint32_t now, uint32_t heartbeatBudgetMs) {
  if (!armed_ || !moving_ || now - lastWrite_ < 20) return;
  // Never write a motion update after a watchdog deadline.
  if (!heartbeatBudgetMs) { stop(false); return; }
  const float budget = speed_ * min(now - lastUpdate_, static_cast<uint32_t>(50)) / 1000.0f;
  lastUpdate_ = lastWrite_ = now;
  moving_ = false;
  for (int i = 0; i < Logical::count; ++i) {
    estimate_[i] = constrain(target_[i], estimate_[i] - budget, estimate_[i] + budget);
    moving_ |= estimate_[i] != target_[i];
  }
  if (!emit()) { known_ = false; fault_ = "pwm_write_failed"; stop(false); }
}
