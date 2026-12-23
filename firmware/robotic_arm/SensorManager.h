#pragma once
#include <Arduino.h>

struct SensorConfig {
  bool interfaceVerified = false;
  bool inductiveActiveHigh = false;
  float mmPerMicrosecond = 0;  // Supplied only by a verified model-specific adapter.
  float minimumMm = 0;
  float maximumMm = 0;
  float presenceMm = 0;
  uint32_t echoTimeoutMs = 0;
  uint32_t debounceMs = 0;
  uint32_t inductiveTimeoutMs = 0;
};

class SensorManager {
 public:
  explicit SensorManager(SensorConfig config = {}) : config_(config) {}
  void echo(uint32_t widthUs, uint32_t now) {
    if (!config_.interfaceVerified || config_.mmPerMicrosecond <= 0) return;
    const float candidate = widthUs * config_.mmPerMicrosecond;
    measured_ = widthUs > 0 && candidate >= config_.minimumMm && candidate <= config_.maximumMm;
    distance_ = candidate;
    echoAt_ = now;
  }
  void inductiveLevel(bool high, uint32_t now) {
    if (!config_.interfaceVerified) return;
    const bool level = high == config_.inductiveActiveHigh;
    if (!sampled_ || pending_ != level) {
      pending_ = level;
      changedAt_ = now;
      sampled_ = true;
    }
    if (now - changedAt_ >= config_.debounceMs) {
      if (!inductiveValid_ || level != inductive_) inductiveAt_ = now;
      inductiveValid_ = true;
      inductive_ = level;
    }
    lastInputAt_ = now;
  }
  bool distanceValid(uint32_t now) const { return measured_ && now - echoAt_ < config_.echoTimeoutMs; }
  bool proximityValid(uint32_t now) const {
    return inductiveValid_ && now - lastInputAt_ < config_.inductiveTimeoutMs;
  }
  float distance() const { return distance_; }
  bool presence() const { return distance_ <= config_.presenceMm; }
  bool inductive() const { return inductive_; }
  uint32_t echoAt() const { return echoAt_; }
  uint32_t inductiveAt() const { return inductiveAt_; }

 private:
  SensorConfig config_;
  bool measured_ = false;
  bool sampled_ = false;
  bool inductiveValid_ = false;
  bool pending_ = false;
  bool inductive_ = false;
  float distance_ = 0;
  uint32_t echoAt_ = 0;
  uint32_t inductiveAt_ = 0;
  uint32_t changedAt_ = 0;
  uint32_t lastInputAt_ = 0;
};
