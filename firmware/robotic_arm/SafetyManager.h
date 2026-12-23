#pragma once
#include "ServoController.h"
#include "ConveyorController.h"

class SafetyManager {
 public:
  SafetyManager(ServoController& arm, ConveyorController& conveyor) : arm_(arm), conveyor_(conveyor) {}
  void heartbeat(uint32_t now) { last_ = now; started_ = true; }
  uint32_t remaining(uint32_t now) const {
    return started_ && now - last_ < Board::watchdogMs ? Board::watchdogMs - (now - last_) : 0;
  }
  void tick(uint32_t now) {
    if (started_ && !remaining(now) && !fault_) {
      stop(false);
      fault_ = "heartbeat_timeout";
    }
  }
  void stop(bool releaseTorque) {
    arm_.stop(releaseTorque);
    conveyor_.stop();
  }
  bool canArm(uint32_t now) const { return !fault_ && remaining(now); }
  const char* fault() const { return fault_; }

 private:
  ServoController& arm_;
  ConveyorController& conveyor_;
  const char* fault_ = nullptr;
  uint32_t last_ = 0;
  bool started_ = false;
};
