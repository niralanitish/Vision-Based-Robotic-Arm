#include "CommandProtocol.h"
#include <string.h>

namespace {
bool equal(const char* a, const char* b) { return a && b && strcmp(a, b) == 0; }
bool identifier(const char* value) {
  return value && strlen(value) == 32 && strspn(value, "0123456789abcdef") == 32;
}
int jointIndex(const char* value) {
  for (int i = 0; i < Logical::count; ++i) if (equal(Logical::names[i], value)) return i;
  return -1;
}
bool number(JsonVariantConst field, float low, float high) {
  if (field.is<bool>() || !field.is<float>()) return false;
  const float value = field.as<float>();
  return isfinite(value) && value >= low && value <= high;
}
size_t wireKeyCount(const char* input) {
  bool inString = false, escaped = false;
  size_t count = 0;
  for (const char* current = input; *current; ++current) {
    if (escaped) escaped = false;
    else if (inString && *current == '\\') escaped = true;
    else if (*current == '"') inString = !inString;
    else if (!inString && *current == ':') ++count;
  }
  return count;
}
}

void CommandProtocol::poll(uint32_t now) {
  if (motionState_ && equal(motionState_, "accepted") && !arm_.moving()) {
    motionState_ = arm_.fault() ? "fault" : arm_.armed() ? "estimated_complete" : "cancelled";
  }
  if (sent_ < total_) {
    const int room = port_.availableForWrite();
    if (room > 0) sent_ += port_.write(reinterpret_cast<const uint8_t*>(outgoing_ + sent_),
                                       min(total_ - sent_, static_cast<size_t>(room)));
    if (sent_ < total_) return;
  }
  for (int budget = 0; budget < 128 && port_.available(); ++budget) {
    const int next = port_.read();
    if (next < 0) return;
    if (next == '\n') {
      if (!dropping_ && size_) {
        incoming_[size_] = '\0';
        process(now);
      }
      size_ = 0;
      dropping_ = false;
      if (sent_ < total_) return;
    } else if (!dropping_) {
      if (size_ + 1 >= sizeof(incoming_)) dropping_ = true;
      else incoming_[size_++] = static_cast<char>(next);
    }
  }
}

void CommandProtocol::process(uint32_t now) {
  JsonDocument doc;
  if (deserializeJson(doc, static_cast<const char*>(incoming_), size_, DeserializationOption::NestingLimit(4))) return;
  const JsonObjectConst request = doc.as<JsonObjectConst>();
  const char* session = request["session"] | "";
  const char* id = request["id"] | "";
  const char* cmd = request["cmd"] | "";
  const uint32_t seq = request["seq"] | 0u;
  if (!identifier(session) || !identifier(id) || !request["seq"].is<uint32_t>() || seq == 0 || seq > INT32_MAX) return;
  if (!request["v"].is<int>() || request["v"].as<int>() != 1) {
    reply(request, "rejected", "Unsupported protocol version.", now, false);
    return;
  }
  const JsonObjectConst params = request["params"].as<JsonObjectConst>();
  if (request.size() != 6 || params.isNull() || !*cmd || wireKeyCount(incoming_) != request.size() + params.size()) {
    reply(request, "rejected", "Invalid command envelope.", now, false);
    return;
  }
  if (*session_ && !equal(session_, session)) {
    reply(request, "rejected", "Session mismatch; restart firmware session explicitly.", now, false);
    return;
  }
  if (seq == sequence_ && cachedSize_ && equal(previous_, incoming_)) {
    memcpy(outgoing_, cached_, cachedSize_);
    total_ = cachedSize_;
    sent_ = 0;
    return;
  }
  if (seq <= sequence_) {
    reply(request, "rejected", "Sequence already used.", now, false);
    return;
  }
  if (!*session_ && !equal(cmd, "HELLO")) {
    reply(request, "rejected", "HELLO is required.", now, false);
    return;
  }
  dispatch(request, now);
}

void CommandProtocol::dispatch(JsonObjectConst request, uint32_t now) {
  const char* cmd = request["cmd"] | "";
  const JsonObjectConst params = request["params"].as<JsonObjectConst>();
  const bool moveJoint = equal(cmd, "MOVE_JOINT");
  const bool movePose = equal(cmd, "MOVE_POSE");
  const bool setSpeed = equal(cmd, "SET_SPEED");
  const bool conveyorDuty = equal(cmd, "CONVEYOR_SET_SPEED");
  const bool arm = equal(cmd, "ARM_OUTPUTS");
  const size_t fields = moveJoint ? 2 : movePose ? Logical::count : setSpeed || conveyorDuty || arm ? 1 : 0;
  const char* detail = nullptr;
  const char* status = "acknowledged";
  int joint = -1;
  if (params.size() != fields) detail = "Invalid parameter fields.";
  else if (moveJoint) {
    joint = jointIndex(params["joint"] | "");
    if (joint < 0 || !number(params["angle"], Logical::low[joint], Logical::high[joint])) detail = "Invalid joint target.";
  } else if (movePose) {
    for (int i = 0; i < Logical::count; ++i) if (!number(params[Logical::names[i]], Logical::low[i], Logical::high[i])) detail = "Invalid pose.";
  } else if (arm && (!params["confirm"].is<bool>() || !params["confirm"].as<bool>())) detail = "Explicit arming confirmation required.";
  else if (setSpeed && !number(params["speed"], Logical::speedLow, Logical::speedHigh)) detail = "Invalid speed.";
  else if (conveyorDuty && !number(params["duty"], 0, 100)) detail = "Invalid duty.";

  if (detail) {
    reply(request, "rejected", detail, now, *session_ != '\0');
    return;
  }
  if (equal(cmd, "HELLO")) {
    if (*session_) detail = "Session already established.";
    else {
      strlcpy(session_, request["session"] | "", sizeof(session_));
      safety_.heartbeat(now);
    }
  } else if (equal(cmd, "HEARTBEAT")) safety_.heartbeat(now);
  else if (equal(cmd, "GET_STATUS") || equal(cmd, "GET_SENSOR_STATUS")) {}
  else if (equal(cmd, "STOP_ALL") || equal(cmd, "DISARM_OUTPUTS")) {
    safety_.stop(equal(cmd, "DISARM_OUTPUTS"));
    if (equal(motionState_, "accepted")) motionState_ = "cancelled";
    status = "cancelled";
  } else if (equal(cmd, "CONVEYOR_STOP")) {
    if (!conveyor_.stop()) { status = "fault"; detail = "Conveyor driver failed to stop."; }
  } else if (arm) {
    if (!arm_.calibrated()) detail = "Physical outputs disabled or calibration unverified.";
    else if (!safety_.canArm(now) || !arm_.arm(now)) detail = "Arming conditions not met.";
  } else if (moveJoint || movePose || equal(cmd, "HOME") || equal(cmd, "OPEN_GRIPPER") || equal(cmd, "CLOSE_GRIPPER") ||
             setSpeed || equal(cmd, "CONVEYOR_START") || conveyorDuty) {
    if (!arm_.armed() || !safety_.canArm(now)) detail = "Device unarmed or faulted.";
    else if (setSpeed) arm_.setSpeed(params["speed"].as<float>());
    else if (equal(cmd, "CONVEYOR_START") || conveyorDuty) {
      const bool success = conveyorDuty ? conveyor_.setSpeed(params["duty"].as<float>()) : conveyor_.start();
      if (!success) { status = "fault"; detail = "Conveyor driver unavailable or command failed."; }
    } else {
      float pose[Logical::count];
      for (int i = 0; i < Logical::count; ++i) {
        pose[i] = movePose ? params[Logical::names[i]].as<float>() : equal(cmd, "HOME") ? Logical::home[i] : arm_.estimate(i);
      }
      if (moveJoint) pose[joint] = params["angle"].as<float>();
      if (equal(cmd, "OPEN_GRIPPER")) pose[4] = Logical::high[4];
      if (equal(cmd, "CLOSE_GRIPPER")) pose[4] = Logical::low[4];
      if (!arm_.command(pose, now)) detail = "Motion unavailable or currently active.";
      else {
        strlcpy(motionId_, request["id"] | "", sizeof(motionId_));
        motionState_ = arm_.moving() ? "accepted" : "estimated_complete";
        status = motionState_;
      }
    }
  } else detail = "Unsupported command.";
  if (detail && equal(status, "acknowledged")) status = "rejected";
  if ((safety_.fault() || arm_.fault()) && equal(status, "acknowledged")) status = "fault";
  reply(request, status, detail ? detail : "", now, *session_ != '\0');
}

void CommandProtocol::reply(JsonObjectConst request, const char* status, const char* detail, uint32_t now, bool remember) {
  JsonDocument response;
  response["v"] = 1;
  response["id"] = request["id"];
  response["session"] = request["session"];
  response["seq"] = request["seq"];
  response["status"] = status;
  response["detail"] = detail;
  JsonObject data = response["data"].to<JsonObject>();
  data["device"] = "esp32_firmware";
  data["firmware"] = Board::firmware;
  data["armed"] = arm_.armed();
  data["physical_outputs"] = arm_.pwmHeld();
  data["calibration"] = arm_.calibrated() ? "verified" : "unverified";
  data["speed"] = arm_.speed();
  data["feedback"] = nullptr;
  data["fault"] = safety_.fault() ? safety_.fault() : arm_.fault();
  JsonObject commanded = data["commanded"].to<JsonObject>();
  JsonObject estimated = data["estimated"].to<JsonObject>();
  if (arm_.known()) for (int i = 0; i < Logical::count; ++i) {
    commanded[Logical::names[i]] = arm_.target(i);
    estimated[Logical::names[i]] = arm_.estimate(i);
  }
  if (motionState_) {
    JsonObject motion = data["motion"].to<JsonObject>();
    motion["id"] = motionId_;
    motion["status"] = motionState_;
  } else data["motion"] = nullptr;
  JsonObject conveyor = data["conveyor"].to<JsonObject>();
  conveyor["enabled"] = conveyor_.running();
  conveyor["duty_pct"] = conveyor_.duty();
  conveyor["measured_mm_s"] = nullptr;
  conveyor["fault"] = conveyor_.fault();
  JsonObject sensors = data["sensors"].to<JsonObject>();
  sensors["source"] = "firmware_sensor_interface";
  sensors["valid"] = sensors_.distanceValid(now);
  if (sensors_.distanceValid(now)) {
    sensors["distance_mm"] = sensors_.distance();
    sensors["present"] = sensors_.presence();
    sensors["observed_ms"] = sensors_.echoAt();
  } else {
    sensors["distance_mm"] = nullptr;
    sensors["present"] = nullptr;
    sensors["observed_ms"] = nullptr;
  }
  if (sensors_.proximityValid(now)) {
    sensors["inductive"] = sensors_.inductive();
    sensors["inductive_ms"] = sensors_.inductiveAt();
  } else {
    sensors["inductive"] = nullptr;
    sensors["inductive_ms"] = nullptr;
  }

  if (measureJson(response) >= Board::maxFrame) return;
  total_ = serializeJson(response, outgoing_, Board::maxFrame);
  outgoing_[total_++] = '\n';
  sent_ = 0;
  if (remember) {
    sequence_ = request["seq"].as<uint32_t>();
    strlcpy(previous_, incoming_, sizeof(previous_));
    memcpy(cached_, outgoing_, total_);
    cachedSize_ = total_;
  }
}
