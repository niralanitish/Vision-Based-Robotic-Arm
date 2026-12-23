#pragma once
#include <Arduino.h>

class ConveyorController {
 public:
  using Drive = bool (*)(float dutyPercent);
  explicit ConveyorController(Drive driver = nullptr) : driver_(driver) {}
  bool setSpeed(float duty) {
    if (!isfinite(duty) || duty < 0 || duty > 100) return false;
    if (!driver_) { fault_ = "driver_unverified"; return false; }
    duty_ = duty;
    return !running_ || (duty_ ? start() : stop());
  }
  bool start() {
    if (!driver_) { fault_ = "driver_unverified"; return false; }
    if (duty_ <= 0 || !driver_(duty_)) { stop(); fault_ = "driver_rejected"; return false; }
    fault_ = nullptr;
    return running_ = true;
  }
  bool stop() {
    running_ = false;
    const bool stopped = driver_ == nullptr || driver_(0);
    if (!stopped) fault_ = "driver_stop_failed";
    return stopped;
  }
  void stationPresence(bool verifiedReading, bool present) {
    if (stationStop_ && running_ && verifiedReading && present) stop();
  }
  void configureStationStop(bool value) { stationStop_ = value; }
  bool running() const { return running_; }
  float duty() const { return duty_; }
  const char* fault() const { return fault_; }

 private:
  Drive driver_ = nullptr;
  bool running_ = false;
  float duty_ = 0;
  bool stationStop_ = false;
  const char* fault_ = nullptr;
};
