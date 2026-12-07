## [3.0.1] - in Progress


## [3.0.0] - 2025-12-07

### Added
- Added optional Matter exposure for supported accessories while preserving the existing HomeKit services and HTTP, HTTPS, and MQTT configurations.
- Added Matter mappings that route supported commands through the existing HomeKit service handlers and synchronize state changes.
- Combined temperature/humidity sensors are represented by separate Matter temperature and humidity endpoints.
- Added a custom Homebridge configuration UI for managing devices, with schema-aware fields and conditional settings. The UI can be disabled by setting the top-level `"customUi": false` in `config.schema.json`.

### Fixed
- Routed humidity updates to the humidity endpoint and stopped sending air-quality accessories' carbon monoxide concentration to an unsupported Matter cluster.

## [2.3.4] - 2025-11-12
- "node": "^22.12.0 || ^24.0.0 || ^26.0.0",
- Dropped support for Node.js 20; minimum required version is now 22.12.0.
- Updated Axios to `^1.21.1` and MQTT to `^5.16.1`.
- Removed redundant `@types/axios`; Axios provides its own TypeScript declarations.

## [2.3.3]
- Dependencies update
- Added dedicated HTTP agent support alongside HTTPS agent support.
- Status data fetches, including individual and shared polling, now use the agent matching the URL protocol.

## [2.3.2] 
- Added optional `transform` function to the sensor type definition.
- Currently used **only for `LightSensor`**.  
  
### 🛠️ How it works
  
- For `LightSensor`, the sensor definition includes a `transform` function.
- When a value is read for `LightSensor`, the code checks:
  - if the sensor has a `transform` function,
  - if yes, it passes the raw value into `transform(...)`,
  - the returned value is then sent to HomeKit.
- In practice: for `LightSensor`, `0` is transformed to `0.0001` before updating the characteristic.


## [2.3.1]
### ✅ New Features
- Battery monitoring adding to all sensors types

### 🛠️ Improvements
- Updated `package.json`, `build.yml` 

## [2.3.0] - 2025-11-25
### ⚠️ Breaking Changes
- Dropped support for Node.js v18  
- Minimum required Node.js version is now **v20.18**
- config.schema.json converted to Array do to UI issues in homebridge-config-ui-x 5.9 amd newer. There is still tabarray version available,
rename file config.schema.json.tabarray BUT use it only with up to homebridge-config-ui-x 5.8 version

### ✅ New Features
- Added support for Node.js v24  
- Battery monitoring added to Temperature/Humidity accessory  
- Introduced accessory-only Battery service

### 🛠️ Improvements
- Updated `package.json` with fixes and adjustments  
- Enhanced `config.schema.json` structure


## [2.2.0] - 2025-09-30

### Added
- ✅ Support for self-signed HTTPS certificates via new `HttpsAgentManager` class.
- ✅ UI configuration option `ignoreHttpsCertErrors` to skip certificate validation when needed.
- ✅ UI field `trustedCert` to provide inline PEM certificate content directly in config.
- ✅ Centralized HTTPS agent logic with caching to avoid redundant instantiation.
- ✅ Integrated HTTPS agent support across all polling methods (sensor, switch, outlet, lightbulb).

### Changed
- 🔄 Refactored all polling classes to use shared `HttpsAgentManager` for secure and consistent HTTPS handling.
- 🔄 Improved error logging for Axios HTTPS failures, including certificate-related issues.

### Fixed
- 🛠 Prevented duplicate HTTP requests in shared polling scenarios.
- 🛠 Ensured HTTPS agent is only instantiated when required, with runtime checks for lean operation.
