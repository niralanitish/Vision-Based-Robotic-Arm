# Vision-Based Robotic Arm for AI-Powered Automation

A B.Tech final-year project for designing and testing robotic automation in simulation. The console combines a five-actuator robotic arm, a virtual conveyor, and local computer vision. Phase 12.1 adds an ESP32 firmware scaffold and a backend-owned virtual device for testing the hardware protocol.

## Implemented features

| Workspace | Capabilities |
| --- | --- |
| 3D Simulator and Manual Control | Articulated yellow-arm GLB, joint control, forward and inverse kinematics, Cartesian targets, and joint-space trajectory previews |
| Teach & Repeat and Task Library | Programmable sequences, SQLite task storage, and execution history |
| Conveyor and Autonomous Simulation | Virtual object detection and sorting, simulated attachment and placement, recovery, and session analytics |
| AI Control | Offline deterministic rules, optional Gemini and Ollama providers, validated proposals, and explicit movement confirmation |
| Live Camera | Local YOLO11 Nano and OpenCV, camera and media inputs, tracking, colour estimation, and virtual or checkerboard calibration tools |
| Settings | Virtual ESP32 connection and command tests, simulated sensor fixtures, fault injection, and unverified physical calibration drafts |

## System architecture

```mermaid
flowchart LR
  UI["React console"] --> SIM["Browser robot and conveyor simulation"]
  UI --> API["FastAPI via same-origin API proxy"]
  API --> DB["SQLite tasks, execution and optional detection history"]
  API --> AI["Optional Gemini or Ollama interpretation"]
  API --> CV["Local YOLO and OpenCV"]
  API --> EMU["Owned virtual ESP32 session"]
  FW["Arduino ESP32 firmware scaffold"] -. "Protocol v1" .- EMU
```

The browser simulation works independently of the emulator. Physical outputs and USB serial control remain disabled. Physical camera-to-robot calibration, exact electrical interfaces, on-device firmware verification, and hardware positioning accuracy remain pending. Camera observations cannot initiate robotic movement.

Source directories are `frontend/` for the console and simulator, `backend/` for services and persistence, `firmware/` for the ESP32 sketch, and `robot_arm_reference/` for shared constraints and mechanical references. The deployed GLB is shipped under `frontend/public/models/`.

The backend status comes from a real health check every 10 seconds and on demand. The activity log records the initial result and subsequent connection transitions during the current browser session. The theme choice is stored locally when browser storage is available.

Simulation mode identifies the software-only workspace. Physical hardware is disconnected, sensor readings are unavailable, and the performance panel shows dashes until telemetry exists. Dashboard quick controls are reserved for hardware and remain disabled. Simulator controls are available on the 3D Simulator page. Browsers without usable WebGL 2 show a static schematic.

## Windows setup

Use PowerShell and start in the Vision-Based-Robotic-Arm folder. The development environment uses Python 3.12.10, Node.js 24.20.0, and npm 11.19.0.

~~~powershell
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r backend\requirements-dev.txt
.\.venv\Scripts\python.exe -m pip install -r backend\requirements-vision-cpu.txt
npm.cmd --prefix frontend ci
~~~

If the Python launcher is unavailable and Python was installed in its default per-user location, use the following command to create the virtual environment.

~~~powershell
& "$env:LOCALAPPDATA\Programs\Python\Python312\python.exe" -m venv .venv
~~~

Activation is optional because the commands use the virtual environment directly. For a runtime-only setup, install from backend/requirements.txt.

## Run locally

In the backend terminal, start FastAPI.

~~~powershell
.\.venv\Scripts\python.exe -m uvicorn app.main:app --app-dir backend --host 127.0.0.1 --port 8000 --reload --reload-dir backend
~~~

In a second terminal, start Vite.

~~~powershell
npm.cmd --prefix frontend run dev
~~~

Open the console and look for **Backend Connected** in the top bar. Use the refresh button beside the status for an immediate check after starting or restarting the backend. The health endpoint returns HTTP 200 and {"status":"ok"}. [Console](http://127.0.0.1:5173) · [GET /api/health](http://127.0.0.1:8000/api/health) · [API docs](http://127.0.0.1:8000/docs)

To use another API URL, copy frontend/.env.example to frontend/.env.local, set VITE_API_URL, and restart Vite. The backend allows localhost and 127.0.0.1 on Vite's development port 5173 and preview port 4173. Set the FRONTEND_ORIGINS PowerShell environment variable to a comma-separated list of frontend origins before starting Uvicorn to override those defaults.

## Verify the application

~~~powershell
npm.cmd --prefix frontend exec -- tsc --project frontend/tsconfig.json --noEmit
npm.cmd --prefix frontend test
npm.cmd --prefix frontend run build
.\.venv\Scripts\python.exe -m pip check
.\.venv\Scripts\python.exe firmware\generate_constraints.py --check
Push-Location backend
..\.venv\Scripts\python.exe -m unittest discover -s tests -v
Pop-Location
~~~

To serve the production build locally, run npm.cmd --prefix frontend run preview. [Frontend preview](http://127.0.0.1:4173)

Check the dashboard in desktop and mobile viewports. Open the mobile navigation, visit a planned module, and return to the dashboard. Toggle the theme and reload to check that it persists. Stop and restart the API to verify the status and activity log, and confirm that the four hardware controls remain disabled.

On **3D Simulator**, move each slider and compare the current and target angles. Open and close the gripper, select each camera view, and try orbit, zoom, and pan. Run the demonstration, interrupt it with **Simulation stop**, then use **Home**. Return to the Dashboard during a move to verify that the preview and joint readings follow the same simulated pose.

## Phase 4 manual control

Open **Manual Control** to move the simulated arm using a joint slider, a numeric target, fine adjustments of 1° or 5° in either direction, or a hold-to-jog button. Slider drags commit on release. Numeric targets commit on Enter or when the field loses focus. The panel distinguishes current angles from accepted targets and shows each actuator's configured limits. Angles are logical degrees. The gripper angle represents actuator travel, and none of the inputs are physical PWM values.

The global speed slider changes the interpolation rate in degrees per second without repositioning the arm. **Custom Pose** validates all five fields before moving any joint. **Reset Inputs** fills the form from the configured home pose without commanding movement. **Copy Current Pose** copies the simulated angles into the form. The form has no persistent storage.

Jogging holds the selected direction until release, the joint limit, pointer cancellation, lost capture or focus, or navigation away. Every jog uses the shared controller and its existing animation loop. The optional keyboard jog pad responds to **Left** and **Right** while focused. The individual jog buttons also support holding **Space** or **Enter** while focused. **Escape** stops motion while focus is in Manual Control. The keyboard jog pad does not intercept arrow keys in numeric fields.

An accepted manual move supersedes the active command, cancels any demonstration or jog, and holds unspecified joints at their current position. Rejected commands leave the active movement intact. **Simulation Stop** cancels interpolation, demo, and jog ownership immediately and holds the simulated pose. A new command is required to move again. The stop is a software simulation feature. The most recent 100 recorded commands remain in memory across navigation and can be cleared with **Clear History**. History distinguishes accepted commands in progress from completed, cancelled, and rejected commands.

Verify an out-of-range numeric value and an invalid custom pose, then check that valid commands update the joint and TCP readouts. Test jog release, pointer cancellation, focus loss and navigation. Start a demo in 3D Simulator, switch to Manual Control, and stop it with Escape. Check that manual commands remain usable with FastAPI disconnected and with the static viewport fallback.

Future hardware control requires verified joint axes, servo calibration and limits, physical emergency-stop wiring, and a separate hardware controller. Simulated motion does not establish collision clearance or safe physical operation.

## Phase 5 Teach & Repeat

Open **Teach & Repeat** and choose **Create New Task**, enter the task name and description, and set the default speed. Move the arm using the joint panel, then select **Capture Current Pose** to copy its actual simulated angles. A capture during motion takes the current position at that instant. **Add Step** opens an editor. Select a step to see its pose and estimated TCP through **Preview Step**. The marker shows the target in the viewport without moving the arm. **Run Selected Step** executes just that step once, including its delay.

With **Start Recording**, completed Manual commands add movement steps. This includes committed slider and numeric commands, fine steps, gripper, Home, custom poses, and jogs released normally or completed at a limit. A paused recording ignores completions until recording resumes. Rejected, interrupted, and cancelled commands are excluded. The recording listens to controller completion events independently of command history, and it cannot run alongside playback. Teaching and recording state stay available during navigation.

Edit or duplicate steps, remove them with confirmation, or reorder with **Move Up** and **Move Down**. Supported types are **Move to pose**, **Open gripper**, **Close gripper**, **Wait**, and **Home**. A pose sets all five actuators. Gripper steps hold the other joints at their current angles. Home uses the configured pose. Wait holds the pose for the configured delay. All steps store a complete logical pose, a speed in degrees per second, and a delay in milliseconds.

**Play Task** validates and snapshots the draft, then sequences moves through the same simulation controller. The executor waits for motion to finish before counting the delay. Pause freezes motion or the remaining delay. Resume continues from that state. Stop cancels the task and holds the current pose. Restart explicitly begins the last execution snapshot from step one. A valid manual command or Simulator demo can take ownership from a task. Rejected commands leave playback intact. An active-task banner provides a cross-page simulation stop. Browser reload starts with no active task.

Repeat modes are single, 1–100 cycles, or continuous. The timeline shows pending, active, completed, paused, failed, and cancelled steps. A cycle completes after its final delay. The estimate adds the maximum joint-angle distance divided by the programmed step speed plus each delay, using the present pose for the initial estimate. Continuous mode estimates the first cycle. Actual elapsed time excludes paused time and reflects the simulation clock and scheduler, while finite progress counts completed steps. None of these figures are physical performance measurements.

**Save Task** writes a versioned record to the selected repository. Use **Load Task**, **Rename Task**, and **Delete Task** from the saved-task selector. JSON export provides a portable copy. Import validates the structure and never starts playback. The schema uses version 1, task and step IDs, timestamps, name and description, an optional category, ordered steps, a default speed, and a repeat rule. Limits include 100 steps per task, 60,000 ms per delay, and 256 KB per imported task. The browser repository has a 40-task cap and a 1 MB storage budget.

Verify capture and recording with manual moves, including a normal jog release and a cancelled move. Save and reload, export and re-import the task, and try an invalid schema. Play a sequence with a wait and a fixed repeat count, pause during movement and during the wait, and verify that an invalid manual command leaves playback running. Navigate to the Dashboard and use the active-task stop. The bundled demo is loaded explicitly and simulates motion only.

The executor exposes typed playback operations that the Task Library and future automation callers can use.

## Phase 6 Task Library and SQLite

The backend initializes `backend/data/robotic_arm.sqlite3` on startup using Python's built-in SQLite support. Set `ROBOT_DATABASE_PATH` before starting FastAPI to use a different file. Relative paths resolve from the backend process's working directory. Schema version 1 uses `PRAGMA user_version`, and startup preserves existing records. Database files in the default data directory are ignored by Git.

| Table | Contents |
| --- | --- |
| `tasks` | Versioned task metadata, category, repeat settings, timestamps, and a revision counter |
| `task_steps` | Ordered steps, scoped step IDs, targets, speed, delay, and description |
| `executions` | Simulation source and lifecycle, immutable task snapshot, timestamps, counters, duration, and outcome details |

The backend uses bound SQL parameters, transactions, and foreign keys. Updates replace steps atomically. Deleting a task removes its steps and clears its foreign-key links on executions while retaining the historical snapshots. The frontend and Pydantic backend use `robot_arm_reference/controller_constraints.json` for joint and speed limits. Geometry and the home pose continue to come from the existing model configuration.

In **Task Library**, search by name, description, or category, sort the saved list, and select a task to inspect its steps and estimated duration. Opening a task in Teach & Repeat loads its revision for editing. Confirm **Run Task** to use the existing executor. Pause, Resume, and Simulation Stop remain available. The Task Library also provides rename, category editing, duplication, deletion, JSON import and export, and history filtering.

**Database storage** is selected by default. When FastAPI is unavailable, select **Local browser storage** to save and load offline tasks explicitly. Manual control, simulation, and task execution run locally. Reconnection does not copy browser tasks or overwrite database records. Use **Migrate Browser Tasks** to copy Phase 5 saves to SQLite. Identical IDs and contents are skipped, conflicting IDs produce a migration error, and the original browser entries stay in place. Browser data is tied to the full origin, including host and port. Open the same address used in Phase 5 because `localhost` and `127.0.0.1` have separate browser storage.

Execution history is populated by the shared executor. Start and terminal results use the same execution ID. A completed, stopped, cancelled, or failed result includes the true completed step and cycle counts. Pending results are retained in the browser when available. Use **Retry History Sync** in Task Library after reconnecting. Repeated writes with the same ID are idempotent. If the browser closes before reporting a terminal result, history may show **Started · completion unreported**. Reload never resumes execution.

### REST API

| Method and route | Purpose |
| --- | --- |
| `GET /api/tasks` | List tasks with `search`, `sort`, `limit`, and `offset` |
| `GET /api/tasks/{id}`, `POST /api/tasks` | Read or create a task |
| `PUT /api/tasks/{id}`, `DELETE /api/tasks/{id}` | Modify or delete using the current revision in the `If-Match` header |
| `POST /api/tasks/{id}/duplicate` | Copy a task with fresh task and step IDs |
| `POST /api/tasks/import`, `GET /api/tasks/{id}/export` | Import validated JSON or export a task |
| `GET /api/executions`, `GET /api/executions/{id}` | Search and filter history or read a single execution |
| `POST /api/executions`, `PUT/PATCH /api/executions/{id}` | Submit a start or terminal execution envelope with retry protection |
| `GET /api/simulation-summary` | Dashboard totals from the SQLite repository |

The API returns **412** for a stale revision, **428** when the revision is missing, **409** for an ID or snapshot conflict, and **422** for invalid data. See the OpenAPI examples under Tasks and Simulation executions. [API documentation](http://127.0.0.1:8000/docs)

### Backup and verification

Stop FastAPI before copying the database so the backup captures a consistent file. From the project directory, run the following with the default database path. Use the configured file instead if you set `ROBOT_DATABASE_PATH`.

~~~powershell
Copy-Item -LiteralPath .\backend\data\robotic_arm.sqlite3 -Destination ".\robotic_arm-backup-$(Get-Date -Format yyyyMMdd-HHmmss).sqlite3"
~~~

Use the commands under **Verify the application** to run the frontend and backend suites. Backend database tests create isolated temporary files. For a browser check, migrate a local task, repeat the migration, save an edit in Teach & Repeat, run it from Task Library, then delete the task and verify that its history remains. Stop and restart the local API to verify browsing, offline saving, and history retry.

The typed repository and execution APIs are available for future Analytics and AI integration. The current API is intended for local development. Execution records describe simulation and do not validate collision safety, physical grasping, or hardware performance.

## Phase 7 virtual conveyor

Open **Conveyor Control** to use the belt alongside the existing robot GLB. The app owns one conveyor controller and one conveyor animation scheduler. The controller advances by elapsed time and processes every object entry, sensor crossing, station arrival, and exit at its geometric travel boundary. The 3D model only displays that state. The Dashboard and the running-conveyor notice use the same state across navigation. A browser reload creates a stopped conveyor with an empty queue. FastAPI is optional for this workspace.

| Provisional setting | Simulation value |
| --- | --- |
| Belt length and width | 240 × 54 mm |
| Surface height | 33 mm, adjustable 20–100 mm |
| Distance along robotics −Y | 141 mm, adjustable 85–220 mm |
| Direction and belt speed | Along +X, 5–85 mm/s, default 30 mm/s |
| Entry / picking station / exit | X −120 / 0 / +120 mm |
| Capacity and spacing | 8 queued or on-belt objects, at least 9 mm between object edges |
| Ultrasonic | 50 mm from entry, 58 mm above surface, 58 mm range |
| Inductive | 83 mm from entry, 28 mm above surface, 18 mm range |

The configuration and six object templates are in `frontend/src/robotics/conveyor/config.ts`. Objects include a metal can, metal block, plastic bottle, plastic block, paper box, and wooden block. Select a template or enqueue the mixed sequence. Material and category are simulator metadata. The object observation interface exposes separate presence, metal-signal, and future camera fields.

The ultrasonic model intersects each object's horizontal footprint with a downward sensing strip. The distance is the mounting height minus the nearest qualifying object's top surface. The inductive model checks its own footprint and vertical gap, and only metallic metadata can activate its output. Each event is associated with an object ID. A **passed without signal** observation is assigned only after an eligible object leaves the inductive region without asserting the signal. The event log timestamps use cumulative belt operating time. The metrics count unique objects and completed events rather than frames.

With **Automatic picking-station stop** enabled, the controller stops at the object's center crossing with a numerical tolerance below 0.001 mm. The app shows the ready object's position and sensor observations. Acknowledge to keep the object on the belt, or remove it manually. Both actions leave the belt stopped until a separate Start or Resume command. The robot receives no automatic movement command.

The default station surface is **(0, −141, 33) mm**. The reference metal block measures 19 × 18 × 16 mm, with a grasp center of **(0, −141, 41) mm**. Its closest sampled TCP is about **2.4 mm** away and passes the existing provisional approach checks. Changing the height, distance, or reference object recomputes reachability. A ready object's dimensions take precedence over the reference selector. The dedicated conveyor scene has no overlapping reference platform. The reference platform remains available in **3D Simulator**.

**Stop Conveyor** holds the objects in place and leaves arm motion independent. **Global Simulation Stop** also stops arm motion, cancels jogging, demonstrations, and active Teach & Repeat playback, and preserves current poses and object positions. After a global stop, an explicit **Start** is required for the conveyor. Physically disconnecting power requires separate hardware and is beyond these software controls.

Use the frontend and backend commands in **Verify the application**. Conveyor tests cover time-step independence, capacity and spacing, sensor geometry, accurate station stopping, acknowledgement, reachability, and global stop. In Edge, check the conveyor scene, toggle sensor regions, run a mixed batch, and navigate to the Dashboard during movement. Stop the local API and verify that the belt and sensors still run.

Physical dimensions, sensor ranges and mounting, motor characteristics, electrical interfaces, and object handling remain unverified. A future ESP32 adapter will need measured values and calibrated sensor events. This simulator has no contact physics, sensor noise, physical grasping, or automatic sorting.

## Phase 8 AI Command Control

Open **AI Control** and choose **Gemini AI**, **Local Ollama model**, or **Deterministic rules**. Deterministic rules run in the browser even when FastAPI is disconnected. Typical commands include `Home`, `Open gripper`, `Set base to 45 degrees`, `Open gripper, then close gripper`, `Start conveyor`, `Sensor status`, `Show my saved tasks`, and `Execute Object Transfer five times`. A follow-up such as `Now move it to 60 degrees` can use the last completed joint command. Commands use logical degrees and mm/s. A task name must match exactly in deterministic mode. When names are ambiguous, use `Show my saved tasks` and specify the task ID.

Ollama receives only the bounded instruction, recent context, current simulation values, and up to 50 task IDs and names from the selected repository. The API requests schema-constrained JSON and independently validates actions, parameters, mechanical bounds, and task identifiers. FastAPI exposes `GET /api/ai/status`, `GET /api/ai/capabilities`, and `POST /api/ai/interpret`. These endpoints interpret requests without executing movement. Unavailable models, timeouts, invalid output, and schema errors are reported. Select deterministic mode explicitly to continue.

The shared command schema in `robot_arm_reference/command_schema.json` currently supports five actions per request. Actions cover joint and complete pose movement, gripper and Home, arm speed, conveyor transport and speed, task lookup and finite execution, task lifecycle controls, read-only robot/conveyor/sensor/task/history queries, global stop, clarification, and unsupported capabilities. The browser validates each proposal, binds confirmation to a one-time token, and rejects stale changes or proposals older than 60 seconds. Commands use real controller results, and sequences await motion or finite task completion before advancing. A valid manual intervention cancels the affected AI sequence. An accepted saved run uses the existing executor and records the `AI Control` source in SQLite. Saved continuous tasks require an explicit finite repeat override for AI execution.

Only a confirmed proposal may start simulated movement. Read-only queries run immediately, and the dedicated **Global Simulation Stop** and exact text `Stop everything` act immediately without a model call. Global stop cancels pending proposals and in-flight requests and stops current simulation operations. Camera recognition, Cartesian commands, physical control, and autonomous picking or sorting are outside the available capability set.

### Phase 8.1 Gemini on Windows

Gemini is the preferred AI provider when configured. Open PowerShell from the project root:

```powershell
Copy-Item backend\.env.example backend\.env
notepad backend\.env
```

Create a key in Google AI Studio. Set `GEMINI_API_KEY` in the local `backend\.env` file and restart FastAPI. Keep that file local and keep the key out of frontend environment variables. The template uses `GEMINI_MODEL=gemini-3.5-flash-lite`. This stable, lightweight model supports structured replies. Set `AI_DEFAULT_PROVIDER` to `gemini`, `ollama`, or `deterministic` to change the initial selection. If the preferred provider is unavailable, the initial selection is Deterministic rules. [Google AI Studio keys](https://aistudio.google.com/app/apikey) · [Gemini model documentation](https://aistudio.google.com/docs/models/gemini-3.5-flash-lite)

Select **Gemini AI** in AI Control to send the instruction, relevant simulation context, and task IDs and names to Google. Google lists a free tier for this model, subject to account eligibility and quota. Google may use free-tier data to improve its products. Use Deterministic rules or optional local Ollama for information that should stay on your device. The provider status check consumes no Gemini inference quota. [Gemini API pricing and data use](https://aistudio.google.com/docs/pricing#gemini-3.5-flash-lite)

Review the validated proposal and use **Confirm and execute** for commands that change the simulation. Global Stop remains available. Provider failures are shown in AI Control and do not run a command. Desktop and mobile use the same FastAPI endpoint. `GET /api/ai/providers` reports provider configuration and `POST /api/ai/interpret` accepts the selected provider. The test commands above run the Gemini tests using mocked responses and errors without a key or cloud quota. A successful real interpretation is needed to verify the configured project's credentials, connectivity, and model access.

### Optional Ollama on Windows

Install Ollama using the Windows installer. Then open PowerShell and choose a local model. Llama 3.2 3B is the default lightweight text model. Use the separately tagged 1B variant if a smaller model is preferred. Model quality on this computer requires local verification. [Ollama Windows installer](https://ollama.com/download/windows) · [Llama 3.2 model sizes](https://ollama.com/library/llama3.2) · [Ollama structured outputs](https://docs.ollama.com/capabilities/structured-outputs)

~~~powershell
ollama --version
ollama list
# Run this only when you intend to download the model.
ollama pull llama3.2:3b
# If the installed Ollama app is running, it already serves the API.
# Otherwise start this in its own terminal.
ollama serve
~~~

Set environment variables in the FastAPI terminal before starting the backend. Defaults are shown below.

~~~powershell
$env:OLLAMA_URL = 'http://127.0.0.1:11434'
$env:OLLAMA_MODEL = 'llama3.2:3b'
$env:OLLAMA_TIMEOUT = '35'
$env:OLLAMA_MAX_RESPONSE_BYTES = '65536'
$env:AI_SCHEMA_VERSION = '1'
$env:AI_ENABLED = '1'
~~~

Set `AI_ENABLED=0` to disable the provider and keep deterministic control available. Check `GET /api/ai/status` before selecting Local Ollama mode. After the model is ready, test a paraphrase such as “Could you turn the base to about thirty degrees?” Review the proposed target and confirm only if it matches.

### Voice input

Voice input is optional and uses English. **Start Listening** attempts on-device recognition if the browser reports an available English language pack. If on-device recognition is unavailable, the app asks for explicit consent before starting browser recognition that may send audio to the browser vendor's service. Permission denial and unsupported browsers keep text input available. Transcripts go into the editable text field and require **Send** and normal confirmation. The app stores no audio and aborts listening on navigation. Browser recognition availability and offline behavior depend on the installed browser and language pack. [Browser on-device recognition](https://developer.mozilla.org/en-US/docs/Web/API/SpeechRecognition/processLocally)

Use the existing frontend and backend test commands. Backend AI tests mock structured Ollama responses and transport failures. A real model run and real microphone input are separate checks.

## Phase 9 Computer Vision

From the project root, install the Windows CPU vision dependencies into the existing virtual environment and download the official YOLO11 Nano detection weights. The model is lazy-loaded on the first analysis and reused for all sources. [Ultralytics installation](https://docs.ultralytics.com/quickstart/) · [YOLO11](https://docs.ultralytics.com/models/yolo11/) · [PyTorch installation](https://pytorch.org/get-started/locally/)

```powershell
.\.venv\Scripts\python.exe -m pip install -r backend\requirements-vision-cpu.txt
New-Item -ItemType Directory -Force backend\models
curl.exe --fail --location https://github.com/ultralytics/assets/releases/download/v8.3.0/yolo11n.pt --output backend\models\yolo11n.pt
(Get-FileHash backend\models\yolo11n.pt -Algorithm SHA256).Hash
```

The verified weight SHA-256 is `0EBBC80D4A7680D14987A577CD21342B65ECFD94632BD9A8DA63AE6417644EE1`. The project ignores `backend/models/`. A trusted administrator may set `VISION_MODEL` to an absolute on-disk detection checkpoint path. PyTorch checkpoints must come from a trusted source. The application does not accept model uploads or URLs. Review Ultralytics' AGPL-3.0 and Enterprise licensing terms for the software and pretrained models before distributing the application or offering network access. The default local workflow uses no paid vision service. [Ultralytics licensing](https://www.ultralytics.com/license)

The verified environment uses Python 3.12.10, PyTorch 2.9.1+cpu, torchvision 0.24.1+cpu, Ultralytics 8.3.235, OpenCV 4.12.0.88, NumPy 2.2.6, and Pillow 12.2.0. The Intel Core Ultra 5 225U and integrated Intel graphics were tested with CPU inference. On another host with supported NVIDIA hardware, install a matching CUDA PyTorch and torchvision pair using the official selector, install `backend/requirements-vision.txt`, and set `VISION_DEVICE=auto` or `cuda:0`. The backend falls back to CPU if the requested CUDA device is unavailable. [PyTorch installation selector](https://pytorch.org/get-started/locally/)

Keep the existing `backend/.env` and add only the settings you need from `backend/.env.example`. Restart FastAPI after changing environment settings. `VISION_DEFAULTS` is JSON supporting camera `index`, `confidence`, `iou`, `size`, `tracking`, `colour`, `history`, and `roi`. ROI uses normalized `x`, `y`, `width` and `height`. `VISION_WIDTH` and `VISION_HEIGHT` request camera resolution. `VISION_FPS` caps the target detection rate and `VISION_VIDEO_FPS` configures video sampling. `VISION_IMAGE_MB`, `VISION_VIDEO_MB`, `VISION_VIDEO_SECONDS`, `VISION_MAX_PIXELS`, `VISION_HISTORY_EVENTS` and `VISION_STALE_SECONDS` bound media, history events per session, and freshness. HSV estimation can be tuned through `VISION_MIN_COLOUR_PIXELS`, `VISION_COLOUR_SHARE`, `VISION_SATURATION_MIN`, `VISION_DARK_MAX` and `VISION_LIGHT_MIN`.

Start the backend and frontend using the Windows commands above. Run a single FastAPI worker on loopback. Open **Live Camera**, select camera index 0 or a USB device's index, then click **Start camera**. The OS assigns indices. Try another index if the camera is busy or unavailable. The camera remains active across navigation until stopped or the backend shuts down. The workspace and optional Dashboard preview both read the same host camera, so a phone viewing the workspace would see the backend host's feed. Phase 9 uses loopback and provides no public camera deployment.

Capture continuously replaces one input slot. Inference samples the latest available image and keeps a four-frame JPEG ring. The browser polls bounded JSON and retrieves matching JPEGs by frame ID, then draws annotations over the source image. Multiple viewers reuse that pipeline. Camera capture FPS, inference FPS, frame age, and average inference latency are measured separately. One uploaded video can be analyzed at a time, with capped frame sampling, cancellation, and temporary file cleanup. Images use JPEG, PNG, or WebP. Supported video containers are MP4, MOV, WebM, MKV and AVI, with codecs determined by the OpenCV build. The default limits are 8 MiB per image, 60 MiB and 60 seconds per video, and about 2.2 megapixels per decoded video frame. Image uploads provide an annotated PNG download. [Ultralytics prediction](https://docs.ultralytics.com/modes/predict/) · [OpenCV documentation](https://docs.opencv.org/)

The baseline loads its actual 80 COCO names, including bottle, cup, book, scissors and cell phone. YOLO confidence is a model score. OpenCV estimates approximate dominant colour in the center of each box using HSV thresholds. Lighting, reflections, shadows, and background can yield mixed or unknown results. ROI is a post-inference filter on box centers. Coordinates are pixels and normalized fractions of the original frame. The app does not estimate depth, physical dimensions, or material. The local tracker associates nearby same-class detections by bounding-box overlap and expires tracks after missed sampled frames. IDs are scoped to a camera or video session and can change on occlusion, fast motion, or restart. [Ultralytics tracking concepts](https://docs.ultralytics.com/modes/track/)

**Save detection history** is off by default. When enabled, SQLite stores session and first-seen events and updates last-seen data on normal session close. It stores no raw frames or uploaded media. Tracking must be enabled for camera and video history. The v2 migration adds `vision_sessions` and `vision_events` while preserving task and execution rows. The history panel reads the latest 100 events.

Ask AI Control “What objects can you see?”, “Is the camera running?” or, with Gemini, “How many bottles are visible?” The dispatcher reads the latest fresh physical-camera observations when answering. Gemini receives only the camera state, freshness, and a bounded set of class labels for recognized vision questions. It receives no image or video. Uploads and virtual conveyor objects remain separate. Camera results cannot initiate motion. Physical calibration, sensor association, inverse kinematics and autonomous picking remain future work.

Run the existing frontend, backend and dependency checks. Vision tests use replayed or mocked camera inputs, generated video and isolated SQLite. For a real model check, download the Ultralytics bus sample and analyze it using **Upload image**. The observed 12-run warm average on this laptop was 25.4 ms per inference and 41.3 ms per sequential image request at inference size 416, about 24.2 requests/s. That is a single-image benchmark. Live camera FPS depends on the device and configured sampling. [Public verification image](https://raw.githubusercontent.com/ultralytics/assets/main/im/bus.jpg)


## Phase 3.1 robot configuration

The simulator loads the supplied articulated yellow kit GLB, with four feet, a fixed pedestal and motor, a rotating plate, open-frame links, five blue micro-servos, brackets, screws, visible shafts, a wrist platform, and serrated geared jaws. The product photo is the reference for appearance. The engineering illustration's four-servo inventory and nominal 220 mm height are approximate.

| Joint | Provisional axis | Logical range |
| --- | --- | --- |
| Base | Model Y, vertical and equivalent to robotics Z | −85° to 85° |
| Shoulder | X, across the shoulder bracket | −28° to 48° |
| Elbow | X, across the upper link | −63° to 60° |
| Wrist | Local Y, through the circular wrist plate | −80° to 80° |
| Gripper | Opposed rotations around local Z at two separate gear centers | 0° to 37° |

The transform hierarchy is **fixed base → base yaw → shoulder pitch → elbow pitch → wrist roll → gripper mount and two fingers**. The arm has four provisional spatial motion axes and one gripper actuator. The gripper value is an angle for one gear. It is neither an extra spatial degree of freedom nor a measured jaw gap.

The original files are in `robot_arm_reference/`. The runtime GLB is an exact copy in `frontend/public/models/`. Its nominal base diameter is 85 mm, the yaw pivot is 29 mm above ground, and the shoulder pivot is 41 mm above ground in the zero configuration. Link pivot spans are 51 and 60 mm, wrist plate diameter is 54 mm, jaw pivots are 16 mm apart and 13 mm above the wrist, and the exported posed height is about 208.62 mm. The servo mount transforms are embedded in the GLB, with their source placements in `robot_arm_reference/build_model.py`.

`robot_model.json` supplies the model node names, local pivots, axes, exported angles and TCP. `frontend/src/robotics/config.ts` supplies validated logical control limits, direction and offset conventions, calibration placeholders, and demo poses. Edit the mechanical source and re-export matching GLB and JSON when joint geometry changes. An independent TCP offset edit can be made in the JSON. The original logical limits are retained. Home now matches the exported model (0°, 22°, −32°, 0°, 12°). Rendering clones each viewport's transforms and assigns absolute local joint quaternions without adding the baked angles again.

The coordinate origin is at the center of the fixed base on the ground. For Three.js/glTF meters (x, y, z), displayed robotics coordinates in millimeters are **(X, Y, Z) = 1000 × (x, −z, y)**. X and Y are horizontal and Z is vertical. Forward kinematics composes local translations and rotations down the four arm-motion joints. The TCP is the fixed intended grasp center [0, 49, 3] mm in wrist-local GLB axes. The jaws actuate symmetrically without changing the TCP frame. The UI displays the TCP, the direction along the tool's local +Y in GLB axes expressed in robotics coordinates, and the end-effector quaternion in the robotics basis.

The shared robot controller keeps the last accepted command, simulated current pose, and active target separate. Stop sets the target to the current pose and cancels any demonstration. The controller rejects unknown joints, nonfinite values, and targets outside the configured limits. Motion uses elapsed time and a speed in degrees per second. This is a kinematic preview without collision, contact, torque, payload, or servo backlash modeling. Browser refresh resets the simulation to the configured home pose.

Phase 3.1 reuses Three.js 0.180.0, React Three Fiber 9.4.0, and Drei 10.7.7 with WebGL 2. It adds no dependencies.

## Workspace and picking reference

Enable **TCP marker**, **Reachable workspace**, and **Reference platform** in the viewport. Boundaries are estimates from 21,546 evenly spaced joint configurations, including each joint's limit endpoints. Estimated TCP bounds in millimeters are X −146.6 to 146.6, Y −146.9 to 133.0, Z 38.6 to 200.8. Maximum sampled horizontal reach is 146.9 mm.

Adjust platform height, center distance along robotics −Y, width, length, and object dimensions. The grasp target sits at the object's center. Validation reports the closest sampled TCP and checks for a candidate within 5 mm, approach Z component ≤ −0.23 (about 13° below horizontal), and at least 4 mm elbow and wrist pivot clearance when they project onto the platform footprint. The object must fit the platform. This is a coarse, oblique approach screen for the kit's current limits.

The default platform at 131 mm distance and 43 mm height gives a closest TCP 13.5 mm from the target. For the default 86 × 55 mm platform and 19 × 18 × 16 mm object, **Apply sampled placement** sets a distance of 141 mm and height of 33 mm. A candidate lands 2.4 mm from the grasp target at the provisional shoulder and elbow limits. This placement is a simulation starting point. Actual dimensions, wrist axis, angle range, calibration, approach clearance, payload capacity, collision constraints, and physical picking accuracy require hardware verification. The sampling does not solve inverse kinematics or simulate moving belts, sensors, mesh collisions, or grasp contact.

## Project layout

- frontend/src/api/ contains the HTTP health client.
- frontend/src/Dashboard.tsx contains the dashboard panels and quick controls.
- frontend/src/components/ contains reusable panels, icons, the static fallback schematic, and backend status tracking.
- frontend/src/components/simulator/ contains the 3D model, workspace viewport, and simulator controls.
- frontend/src/components/manual/ contains manual joint and pose inputs, jog lifecycle handling, status, and command history UI.
- frontend/src/components/teach/ contains task settings, sequence editing, playback status, and the timeline.
- frontend/src/robotics/automation/ contains the versioned format, validation, duration estimation, storage repository, recording integration, and executor.
- frontend/src/pages/ contains the simulator and manual workspaces.
- frontend/src/robotics/ contains the shared config, GLB articulation, command contract, state provider, forward kinematics, and workspace sampler.
- frontend/tests/ verifies the controller, hand-computed poses, actual GLB node transforms, workspace boundaries, and picking checks.
- frontend/src/modules.ts defines the planned navigation entries.
- backend/app/main.py assembles the API and configures browser access.
- backend/app/api/ contains endpoint modules.
- backend/tests/ checks the health response and permitted browser origins.

Future hardware adapters can map logical commands using the separate servo offset, servo direction, and as-yet uncalibrated physical limits. Physical arm integration, autonomous pick-and-place and sorting remain future work.

## Phase 10 Cartesian Control and Camera Calibration

Open **3D Simulator**, enter target X, Y and Z in millimeters, and choose **Solve IK**. X and Y are horizontal and Z points up. The shared FK works in millimeters, converts from Y-up to robotics coordinates as `(X, Y, Z) = (x, -z, y)` while preserving units, and converts millimeters to meters once to render in Three.js. The existing GLB, TCP, joint signs and limits remain authoritative.

Set an optional wrist roll or an approximate approach vector with angular tolerance. The four motion axes are base yaw, shoulder pitch, elbow pitch, and wrist roll. The gripper is independent. Solving arbitrary orientations or independent wrist pitch is outside this mechanism's degrees of freedom. The solver reports the closest sampled/optimized candidate when it cannot validate a solution within the bounded search. A rejected candidate is never substituted for the requested target.

The solver runs locally using bounded multi-start damped least squares on the existing forward kinematics. For each seed the finite-difference Jacobian `J` describes how TCP position changes with logical joint angles. If an approach direction is requested it adds a weighted unit-vector residual. The solver computes `(JᵀJ + λ²I) Δq = Jᵀr`, clamps steps and joint limits, and adapts damping when a trial improves the residual. It seeds from the current pose, configured home, and nearby, separated workspace samples. Valid candidates are ranked by position error, travel, approach error, and proximity to joint limits. This is a bounded search and does not prove a global workspace boundary. [Buss, introduction to damped least squares IK](https://mathweb.ucsd.edu/~sbuss/ResearchWeb/ikmethods/)

Choose **Preview Solution** to show current, target and predicted TCP and the sampled path. With platform placement enabled, click the reference platform to choose X/Y while keeping Z independently editable. From the conveyor, let an object reach **Station hold**, then choose **Use held virtual object** in the simulator to target its catalog-defined center. The shared belt controller holds that object during the approved positioning movement. **Use station reference** loads the center for the reference metal block, even without an object. Neither control actuates the jaws.

The preview uses the same joint interpolation as playback. Each joint moves at the configured angular speed until it reaches its target, and shorter joint movements finish first. Estimated duration equals the largest joint delta divided by speed. The rendered TCP curve samples FK at no more than two degrees of maximum joint travel between samples. Joint limits and sampled ground-plane clearance of the elbow, wrist, and TCP are checked. Other link geometry, obstacle collisions and hardware safety are outside this check. **Execute Movement** requires an explicit click after preview and revalidation from the idle arm. **Global Simulation Stop** cancels pending approval and active movement.

### Virtual camera calibration

In **Live Camera → Camera Calibration → Virtual calibration**, choose a synthetic resolution, select at least four non-collinear reference pairs, and calibrate. The virtual pinhole camera has known intrinsics, eye position and orientation. It projects known points from the configured virtual conveyor surface to a synthetic image. The homography fit uses normalized image and world coordinates. Three separate held-out references measure the planar RMS error in millimeters. At the default station the center pixel maps to approximately `(0, -141, 33) mm` and the independent RMS is approximately `8.7 × 10⁻¹⁴ mm` on noiseless synthetic data.

Click the synthetic image or enter U/V coordinates to map a point. The mapping validates the source, matching resolution, image bounds and conveyor footprint. It returns the known plane height and leaves object depth unknown. A pixel on a monocular image cannot determine object height or three-dimensional position. The synthetic point can be staged in the Simulator for a separate user-initiated solve. Move or resize the relevant model geometry and recalibrate before using the profile. **Save calibration**, **Load calibration**, and **Reset calibration** manage versioned profiles in browser storage.

### Physical camera preparation

Use a flat checkerboard with measured square size. Enter the number of inner corners and a camera/lens identifier including focus and zoom. Upload six to sixteen distinct JPEG, PNG or WebP images from a single resolution. Move the pattern across the frame and vary tilt and distance. OpenCV detects corners, estimates the camera matrix and distortion, and reports total and per-view reprojection RMS in pixels. Weak coverage, insufficient pose variation, implausible intrinsics, and high residuals are rejected or marked invalid. Raw images are discarded and the corner measurements expire. The utility does not activate the webcam. [OpenCV camera calibration tutorial](https://docs.opencv.org/4.13.0/dc/d43/tutorial_camera_calibration_square_chess.html)

A saved intrinsics estimate applies only to the camera settings and resolution of the supplied photos. Collect a new profile after a resolution, focus, zoom or lens change. **Physical robot extrinsics remain pending.** The internal plane-mapping utility can undistort a pixel and intersect its ray with a measured plane only when a trusted caller supplies a verified transform and matching camera identity, mounting revision and resolution. Camera movement invalidates that match. No UI or API in this phase creates verified physical extrinsics or maps real YOLO detections into robot targets.

### AI and verification

Try “What is the current gripper position?”, “Can the arm reach X 0, Y −141, Z 41?”, “Preview a movement to the virtual picking station”, or “Move the simulated gripper to X 0, Y −141, Z 41”. Gemini and Ollama propose typed supported actions. FastAPI cross-checks explicit movement coordinates against the instruction. The browser runs the deterministic solver, previews the result, and uses the one-time approval flow for movements. Camera-derived movement and picking remain unsupported. Cartesian controls and the deterministic command path also work offline.

Use the existing frontend and backend test commands. The regression suite compares existing GLB transforms and analytical TCP targets, validates controller interpolation and confirmation, and exercises calibration with known synthetic projections and invalid inputs. In the local 0.25 mm tolerance benchmark, all 40 seeded FK targets converged. Their mean simulated residual was 0.00373 mm and maximum was 0.01277 mm. The mean warm solve time across the representative set was about 4.48 ms after one 50.38 ms cold solve including workspace initialization. These are model-only benchmarks on one machine. Physical calibration, hardware positioning accuracy, and full collision avoidance remain unverified.

## Phase 11 Autonomous Simulation

Open **Autonomous Simulation**, select **Load mixed demonstration**, then **Start automation**. The loader explicitly queues a metal block, a plastic block and a paper box and validates all three proposed paths. It does not start transport. The default waste rules select A, B and C respectively. The belt keeps each active object at the station until the arm reaches the grasp pose and completes closure. Other objects remain on the belt until the arm completes its return stage.

### Sorting, layout and observations

Metal sorting uses only the selected object's associated inductive history. A positive signal maps to `metal`, a confirmed sensor passage without signal maps to `nonmetal`, and missing or out-of-range results use the configured fallback. Colour, category and waste use virtual metadata. Material handling transfers a suitable object to one configured destination. Custom rules check `category:NAME`, `colour:NAME`, `sensor:metal` / `sensor:nonmetal` and `material:NAME` in that order. Enter one rule per line, such as `category:paper=C`. A fallback can route an unmatched object to Reject or stop the run with the object still at the station. Camera detections remain separate.

Collection zones are elevated, one-slot virtual platforms. Coordinates are robot millimeters, placement Z is the top surface, and dimensions are X × Y × Z.

| Zone | X, Y, Z (mm) | Dimensions (mm) | Default assignment |
| --- | --- | --- | --- |
| A | −104, −94, 75 | 29 × 28 × 4 | Metal |
| B | 104, −94, 75 | 29 × 28 × 4 | Plastic |
| C | 125, −63, 75 | 29 × 28 × 4 | Paper and wood |
| Reject | −125, −63, 75 | 29 × 28 × 4 | Unmatched |

Edit coordinates in **Collection zones** and apply the configuration. Footprints cannot overlap each other or the conveyor frame. Occupied zones cannot be moved until the operator explicitly clears placed objects. Full or infeasible destinations halt the operation and retain the object at the station. Available scopes are one object, 1–20 objects, the queue snapshot, and interruptible continuous operation. Continuous waits for manually supplied objects. It does not generate objects or retry failures automatically.

### Planning, ownership and recovery

The reusable executor coordinates the existing conveyor and arm controllers. It observes the held object, selects the destination, solves all Cartesian waypoints, validates all segments, and executes one step at a time after matching controller completion events. The major stages are approach, grasp, close, verify attachment, lift, transfer, lower, open, verify placement, retreat, and return to the configured home. Wrist roll is fixed at zero by this strategy. Grasp direction and alignment are validated using FK. The provisional jaw range comes from a section through the GLB jaw teeth at the TCP. Narrow objects such as the 14 mm bottle are refused by this simulated jaw reference.

The joint-space preview samples each segment against ground, base, belt deck, and collection decks using conservative link centerline proxies. It also checks close-folded TCP proximity and carried-object clearance. The held object follows a local TCP offset computed when closure completes and stays upright in the simulation. Release is allowed only with the selected slot unoccupied, the jaws open, and the carried center within tolerance. There is no force response, detailed mesh collision, side-wall or sensor-mount collision checking, or physical motion certification.

Pause freezes the operation and stops transport. Resume rechecks the active station or destination and the remaining segment. Global Simulation Stop cancels queued operations and stops the arm and belt. With an attached object, **Recover held object to destination** explicitly completes just that object after revalidation. Manual control resumes after stop when no object is held, or after the held-object recovery finishes. Restarting the browser creates an idle virtual session and clears session observations and analytics.

### AI commands and Analytics

Examples include “Start metal sorting”, “Sort virtual objects by colour”, “Transfer the next conveyor object to Box A”, “Process the next five objects”, “Show current sorting status”, and “Pause automation”. AI-generated runs are bounded to 1–20 objects. The confirmation shows the resolved mapping and scope, and relevant state changes invalidate a pending approval. The deterministic simulation executor performs observation association, classification, planning and execution. Neither AI connectivity nor a camera is required for the workspace.

**Analytics** counts station attempts as processed, closed-and-attached objects as successful simulated grasps, released-and-verified objects as simulated placements, and only home-returned operations as completed cycles. Placement success uses placements divided by station attempts. Timings run from station arrival to safe return, excluding pauses and the conveyor wait. Occupancy is live. Clearing the visible slots retains session totals. Metrics and execution state are session-only and do not change SQLite.

Run the existing frontend and backend test commands. The deterministic demo test advances the shared controllers in 20 ms increments. It placed three objects into A, B, and C in **6.72 s**, **6.68 s**, and **6.88 s** of active simulated cycle time. A separate 14 mm bottle test was rejected before motion and produces no simulated grasp or placement. Physical gripper contact measurements, synchronized sensor fusion, and hardware integration remain future work.

## Phase 12.1 Hardware preparation and virtual ESP32

Open **Settings → Hardware Configuration**, select **Virtual ESP32 emulator**, and explicitly connect. Arm virtual outputs, set a logical joint target, and check both the commanded value and the estimated position. For the conveyor, set a virtual duty percentage before starting. Choose the object, metal or invalid sensor fixture to test status, or inject a timeout, malformed reply, disconnection or device fault. **Software Stop** cancels emulator movement and stops its virtual conveyor. Reconnect creates a new unarmed emulator session. The physical mode stays disabled. Manual Control, Teach & Repeat, and autonomous simulation continue to use the independent browser controller and remain usable offline.

FastAPI owns one emulator session and one operator lease per backend process. The owner token is kept in per-tab browser session storage and sent only to the local backend. Settings renews the 20-second operator lease while active. FastAPI supervises the connection with a 650 ms heartbeat, a 450 ms response budget, and a bounded diagnostic log. The device watchdog expires after 2.5 seconds without communication. Software Stop is available to the configured console origin even when another tab owns the session. Malformed or uncorrelated replies, timeout, and transport loss fault the session. An injected delay at or beyond the response budget is useful for reproducing a failed handshake. There is no automatic motion resumption or command retry. Run one backend worker.

**Discover host serial ports** enumerates COM port metadata via pyserial. The backend has a prepared explicit USB Serial transport and a shared interface for future Wi‑Fi transport. Neither can be selected for device operation in Phase 12.1. Future physical manual, task and AI dispatch must converge on this backend authority. A future physical automation executor must own its state on the backend.

The calibration panel edits versioned, session-only physical drafts. Logical limits come from the existing robot configuration. Physical limits, direction, offset and pulse values are blank by default and verification remains pending. Draft values cannot arm firmware. See the [firmware guide](firmware/README.md) for the provisional ESP32 target, pinned Arduino dependencies, serial protocol, watchdog policy, and requirements for future verified wiring and servo calibration.

### Start and test on Windows

Run the normal FastAPI and Vite commands above. Install `backend/requirements.txt` into the existing virtual environment to obtain `pyserial==3.5`. Run `npm.cmd --prefix frontend test`, `npm.cmd --prefix frontend run build`, and the backend suite from `backend` with `..\.venv\Scripts\python.exe -m unittest discover -s tests -q`. From the project root, run `.\.venv\Scripts\python.exe firmware\generate_constraints.py --check` and `.\.venv\Scripts\python.exe -m pip check`. A physical compile requires a separately configured Arduino ESP32 toolchain.

### Future access from a phone on the same Wi‑Fi

The browser now uses relative `/api` URLs by default. Vite proxies them to the laptop's FastAPI process. Leave `VITE_API_URL` empty for this same-origin setup. Set `ROBOT_API_PROXY_TARGET` on the Vite process if FastAPI listens at a different local address. A separate-origin deployment can set `VITE_API_URL` and list its frontend origin in FastAPI's `FRONTEND_ORIGINS`.

For future private LAN access, the phone would browse the laptop's selected LAN frontend address on the same Wi‑Fi. Keep FastAPI on the laptop behind a same-origin proxy and explicitly allow that frontend origin for browser mutation requests. Gemini credentials stay in FastAPI. YOLO inference and the camera stream use the laptop backend and camera. This phase uses loopback only. Before allowing any real hardware actions from a network client, add authentication, client authorization, secure transport, auditing, and a hardware safety review. Keep the control service off the public internet.


