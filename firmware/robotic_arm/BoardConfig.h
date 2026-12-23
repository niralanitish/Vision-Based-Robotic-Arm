#pragma once
#include <Arduino.h>
#include "LogicalConfig.h"

namespace Board {
constexpr char firmware[] = "12.1.0";
constexpr uint32_t baud = 115200;
constexpr uint32_t watchdogMs = 2500;
constexpr size_t maxFrame = 1536;

// Deliberate Phase 12.1 interlock. Sentinels are not provisional pin assignments or pulse settings.
constexpr bool physicalBuild = false;
constexpr int sda = -1;
constexpr int scl = -1;
constexpr int outputEnable = -1;  // Future active-low PCA9685 OE with independent default-disable protection.
constexpr int i2cAddress = -1;
constexpr float pwmFrequencyHz = 0;

struct Calibration {
  int channel = -1;
  float physicalMin = 0;
  float physicalMax = 0;
  int direction = 0;
  float offset = 0;
  int minPulseUs = 0;
  int maxPulseUs = 0;
  float alignedPose = NAN;
  bool verified = false;
};

constexpr Calibration actuators[Logical::count] = {};
static_assert(!physicalBuild, "Physical builds require the separate approved hardware phase");
}
