# Phase 12.1 ESP32 firmware

The sketch is `robotic_arm/robotic_arm.ino`. The provisional compile target is **ESP32 Dev Module** (`esp32:esp32:esp32`, classic ESP32). Verify the actual module variant before changing the target. `BoardConfig.h` has a compile-time physical build interlock. All GPIO, I²C address, PWM frequency, servo channels, pulse ranges, and aligned start poses are unset. The firmware has no motor or sensor adapter bound in this build.

## Arduino IDE preparation

1. Add Espressif's stable Arduino board index in Arduino IDE under **File → Preferences → Additional Boards Manager URLs**. In Boards Manager select **esp32 by Espressif Systems 3.3.5**. Select **ESP32 Dev Module** as the provisional compile target.
2. In Library Manager install **ArduinoJson 7.4.2**, **Adafruit PWM Servo Driver Library 3.0.3**, and **Adafruit BusIO 1.17.4**. These are the intended dependency versions. Use **Sketch → Verify/Compile** with the device disconnected. [Arduino ESP32 installation](https://docs.espressif.com/projects/arduino-esp32/en/latest/installing.html) · [ArduinoJson v7](https://arduinojson.org/v7/) · [Adafruit driver library](https://docs.arduino.cc/libraries/adafruit-pwm-servo-driver-library/)
3. From the project root, check the generated logical limits and compile if the toolchain is already installed.

```powershell
.\.venv\Scripts\python.exe firmware\generate_constraints.py --check
arduino-cli compile --fqbn esp32:esp32:esp32 firmware\robotic_arm
```

Espressif's stable board package index is [the official ESP32 package index](https://espressif.github.io/arduino-esp32/package_esp32_index.json). Arduino CLI, the ESP32 core, and a compatible compiler were unavailable during Phase 12.1 verification. The generated-limit check ran. The sketch still needs a compile in a configured environment.

## Modules and physical preparation

- `ServoController` maps a logical angle to `offset + direction × angle`, verifies the physical angle range, then interpolates between measured pulse endpoints. It stages outputs behind the future PCA9685 output-enable interlock and uses time-based, rate-limited updates. Ordinary positional servos supply no measured position feedback. Startup sends no Home movement. [Adafruit PCA9685 guide](https://learn.adafruit.com/16-channel-pwm-servo-driver)
- `ConveyorController` requires a verified driver callback and supports duty, start, stop, driver faults, and an optional station-stop input. Duty is a command percentage. Speed in mm/s requires independent measurement and calibration.
- `SensorManager` accepts timestamped echo-width and digital-level samples from interfaces to be verified later. It handles distance validity, presence threshold, timeouts, inductive polarity, and debouncing without blocking the loop.
- `SafetyManager` monitors heartbeat age. `CommandProtocol` processes bounded serial input and output in the main loop and validates session, sequence, command, and parameters. All motion responses refer to elapsed-time estimates.

Future commissioning requires the exact ESP32 board, each servo and power budget, PCA9685 voltage and output-enable behavior, conveyor motor voltage and current, suitable driver and protections, and exact ultrasonic and inductive part numbers. A future authorized bench procedure should verify the support/load behavior, power supply and protection, individual linkage clearance, physical travel and polarity, pulse endpoints, and a measured aligned start pose. Determine sensor interface levels from the selected datasheets and design the required level shifting, isolation, or protection before connecting to ESP32 inputs. No GPIO assignments or sensor voltage ratings are assumed.

## Stop and watchdog policy

Outputs are disabled at boot. The future driver path requires measured calibration and explicit arming at a separately verified aligned pose. `STOP_ALL` and a missed heartbeat stop interpolation, request conveyor stop, and lock further motion. The future servo policy retains the last PWM when the output path is energized. Torque release is a separate disarm action that requires an appropriate supported-load procedure. On an I²C write failure, reported positions become unavailable. Servo torque, power faults, resets, and mechanical support require separate engineering verification. Provide an independent physical emergency-stop mechanism and electrical protection suited to the verified hardware. The protocol stop is a software command with an emulator-only test surface.

Firmware requires a fresh explicit session after reset. An established hardware session remains locked to its session ID until reset. A communication fault remains latched. Future bench approval must cover how to make the mechanism safe before any reset, disarm, or power action.

## USB Serial protocol v1

The proposed USB serial link uses **115200 baud** and one UTF-8 JSON object per LF-terminated frame, at most **1536 bytes** including LF. The Python emulator uses the same frames. Requests have `v`, `id`, `session`, `seq`, `cmd`, and `params`. IDs and session identifiers are 32 lowercase hexadecimal characters. Sequence starts from 1 and increases within the session. A retry keeps the same sequence, ID and frame bytes. The latest identical request can replay its acknowledgement. Retired sequences are rejected without repeating motion. FastAPI sends no automatic motion retry.

```json
{"v":1,"id":"00000000000000000000000000000001","session":"00000000000000000000000000000002","seq":1,"cmd":"HELLO","params":{}}
```

Replies echo `v`, `id`, `session`, and `seq`, and include `status`, `detail`, and `data`. Statuses are `acknowledged`, `rejected`, `accepted`, `estimated_complete`, `cancelled` and `fault`. `data.motion` reports the last movement ID and its evolving state. Telemetry distinguishes commanded and estimated positions, source, arming and feedback. Invalid wire data without a safely correlatable envelope can be discarded. A timeout or malformed reply faults the backend session rather than retrying physical intent.

| Commands | Parameters |
| --- | --- |
| HELLO, GET_STATUS, GET_SENSOR_STATUS, HEARTBEAT | Empty |
| ARM_OUTPUTS | `{"confirm":true}` |
| DISARM_OUTPUTS, STOP_ALL, HOME, OPEN_GRIPPER, CLOSE_GRIPPER | Empty |
| MOVE_JOINT | `joint` and logical `angle` |
| MOVE_POSE | All five logical joint fields |
| SET_SPEED | `speed` in logical °/s |
| CONVEYOR_START, CONVEYOR_STOP | Empty |
| CONVEYOR_SET_SPEED | `duty` percentage in 0–100 |

Run the optional newline protocol emulator from `backend` with `..\.venv\Scripts\python.exe -m app.hardware.emulator`. It reads stdin and writes stdout, exits on EOF, and requires no serial device. A simpler interactive workflow is the application's **Settings** page.
