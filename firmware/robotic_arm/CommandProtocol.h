#pragma once
#include <ArduinoJson.h>
#include "SafetyManager.h"
#include "SensorManager.h"

class CommandProtocol {
 public:
  CommandProtocol(HardwareSerial& port, ServoController& arm, ConveyorController& conveyor,
                  SensorManager& sensors, SafetyManager& safety)
      : port_(port), arm_(arm), conveyor_(conveyor), sensors_(sensors), safety_(safety) {}
  void poll(uint32_t now);

 private:
  void process(uint32_t now);
  void reply(JsonObjectConst request, const char* status, const char* detail, uint32_t now, bool remember);
  void dispatch(JsonObjectConst request, uint32_t now);

  HardwareSerial& port_;
  ServoController& arm_;
  ConveyorController& conveyor_;
  SensorManager& sensors_;
  SafetyManager& safety_;
  char incoming_[Board::maxFrame]{};
  char previous_[Board::maxFrame]{};
  char outgoing_[Board::maxFrame]{};
  char cached_[Board::maxFrame]{};
  char session_[33]{};
  char motionId_[33]{};
  const char* motionState_ = nullptr;
  uint32_t sequence_ = 0;
  size_t size_ = 0, sent_ = 0, total_ = 0, cachedSize_ = 0;
  bool dropping_ = false;
};
