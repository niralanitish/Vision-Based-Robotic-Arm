#pragma once
#include <Adafruit_PWMServoDriver.h>
#include "BoardConfig.h"

class ServoController {
 public:
  void begin();
  bool calibrated() const;
  bool arm(uint32_t now);
  void stop(bool releaseTorque);
  bool setSpeed(float value);
  bool command(const float* requested, uint32_t now);
  void update(uint32_t now, uint32_t heartbeatBudgetMs);
  bool moving() const { return moving_; }
  bool pwmHeld() const { return pwmHeld_; }
  bool armed() const { return armed_; }
  bool known() const { return known_; }
  const char* fault() const { return fault_; }
  float speed() const { return speed_; }
  float target(int i) const { return target_[i]; }
  float estimate(int i) const { return estimate_[i]; }

 private:
  bool emit();
  Adafruit_PWMServoDriver driver_{static_cast<uint8_t>(Board::i2cAddress < 0 ? 0 : Board::i2cAddress)};
  float target_[Logical::count]{};
  float estimate_[Logical::count]{};
  float speed_ = Logical::speedDefault;
  uint32_t lastUpdate_ = 0;
  uint32_t lastWrite_ = 0;
  bool armed_ = false;
  bool moving_ = false;
  bool pwmHeld_ = false;
  bool known_ = false;
  const char* fault_ = nullptr;
};
