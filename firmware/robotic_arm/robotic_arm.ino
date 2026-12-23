#include "CommandProtocol.h"

ServoController arm;
ConveyorController conveyor;  // No verified driver bound.
SensorManager sensors;        // No verified GPIO adapter bound.
SafetyManager safety(arm, conveyor);
CommandProtocol protocol(Serial, arm, conveyor, sensors, safety);

void setup() {
  arm.begin();
  Serial.begin(Board::baud);
}

void loop() {
  const uint32_t now = millis();
  safety.tick(now);
  arm.update(now, safety.remaining(now));
  if (arm.fault()) conveyor.stop();
  conveyor.stationPresence(sensors.distanceValid(now), sensors.presence());
  protocol.poll(now);
}
