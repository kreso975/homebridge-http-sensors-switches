import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import {
  createDevice,
  getDeviceLayoutNodes,
  getAllowedDeviceFields,
  groupDeviceFields,
  normalizeConfigBlocks,
  validateDevices,
} from '../homebridge-ui/public/index.js';

test('normalizes an empty configuration block', () => {
  const result = normalizeConfigBlocks([]);
  assert.equal(result.length, 1);
  assert.equal(result[0].platform, 'HttpSensorsAndSwitches');
  assert.deepEqual(result[0].devices, []);
});

test('preserves existing unknown device fields', () => {
  const result = normalizeConfigBlocks([{
    platform: 'HttpSensorsAndSwitches',
    devices: [{ deviceID: '1', futureSetting: { enabled: true } }],
  }]);

  assert.deepEqual(result[0].devices[0], {
    deviceID: '1',
    futureSetting: { enabled: true },
  });
});

test('validates required fields and duplicate device IDs', () => {
  const devices = [
    { deviceType: 'Switch', deviceID: 'same', deviceName: 'One' },
    { deviceType: 'Outlet', deviceID: 'same', deviceName: 'Two' },
  ];

  const errors = validateDevices(devices);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /same/);
});

test('creates a valid default switch device', () => {
  const device = createDevice();
  assert.equal(device.deviceType, 'Switch');
  assert.equal(device.enableLogging, true);
  assert.equal(device.deviceID, '');
  assert.equal(device.mqttPassword, undefined);
});

test('config schema enables the custom UI', async () => {
  const schema = JSON.parse(await readFile('config.schema.json', 'utf8'));
  assert.equal(schema.pluginAlias, 'HttpSensorsAndSwitches');
  assert.equal(schema.customUi, true);
});

test('confirms device deletion in the UI without browser modal APIs', async () => {
  const source = await readFile('homebridge-ui/public/index.js', 'utf8');
  assert.doesNotMatch(source, /\bwindow\.confirm\s*\(/);
  assert.match(source, /id="confirm-delete-device"/);
  assert.match(source, /id="cancel-delete-device"/);
});

test('focuses and scrolls the device list to a newly added device', async () => {
  const source = await readFile('homebridge-ui/public/index.js', 'utf8');
  const addDeviceHandler = source.match(
    /document\.getElementById\('add-device'\)\.addEventListener\('click', \(\)\s*=>\s*\{([\s\S]*?)\n\s+\}\);/,
  );

  assert.ok(addDeviceHandler);
  assert.match(addDeviceHandler[1], /newDeviceButton\.focus\(\)/);
  assert.match(addDeviceHandler[1], /requestAnimationFrame\(\(\) => \{\s*deviceList\.scrollLeft = deviceList\.scrollWidth;/);
});

test('shows only fields enabled by the selected device type conditions', async () => {
  const schema = JSON.parse(await readFile('config.schema.json', 'utf8'));
  const fields = getAllowedDeviceFields(schema, { deviceType: 'OccupancySensor' });

  assert.ok(fields.includes('paramNameOccupancyDetected'));
  assert.ok(fields.includes('mqttOccupancyDetected'));
  assert.ok(fields.includes('mqttBroker'));
  assert.ok(!fields.includes('mqttSwitch'));
  assert.ok(!fields.includes('urlON'));
  assert.ok(!fields.includes('paramNameTargetPosition'));
});

test('updates RGB and HSV field visibility according to schema conditions', async () => {
  const schema = JSON.parse(await readFile('config.schema.json', 'utf8'));
  const rgbFields = getAllowedDeviceFields(schema, { deviceType: 'LightBulb', useRGB: true });
  const hsvFields = getAllowedDeviceFields(schema, { deviceType: 'LightBulb', useRGB: false });

  assert.ok(rgbFields.includes('rgbParamName'));
  assert.ok(rgbFields.includes('mqttRGB'));
  assert.ok(!rgbFields.includes('hueParamName'));
  assert.ok(!hsvFields.includes('rgbParamName'));
  assert.ok(hsvFields.includes('hueParamName'));
  assert.ok(hsvFields.includes('mqttHue'));
});

test('groups conditionally allowed fields without discarding other configuration keys', async () => {
  const schema = JSON.parse(await readFile('config.schema.json', 'utf8'));
  const groups = groupDeviceFields(schema, {
    deviceType: 'OccupancySensor',
    mqttOccupancyDetected: 'occupancy/topic',
    mqttSwitch: 'switch/topic',
  });

  assert.ok(groups.identity.some(([key]) => key === 'deviceType'));
  assert.ok(groups.mqtt.some(([key]) => key === 'mqttOccupancyDetected'));
  assert.ok(!groups.mqtt.some(([key]) => key === 'mqttSwitch'));
});

test('preserves the schema hierarchy for HTTP security and battery sections', async () => {
  const schema = JSON.parse(await readFile('config.schema.json', 'utf8'));
  const { settings } = getDeviceLayoutNodes(schema);
  const http = settings.items.find(item => item.title?.includes('HTTP'));
  const security = http.items.find(item => item.title === 'Security Settings');
  const battery = http.items.find(item => item.title === 'Battery Settings');

  assert.equal(http.expandable, true);
  assert.equal(security.expandable, true);
  assert.equal(battery.expandable, true);
  assert.match(battery.condition.functionBody, /deviceType === 'Sensor'/);
});
