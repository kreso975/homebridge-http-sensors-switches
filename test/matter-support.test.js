import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';

import { matterValueConversions, registerMatterAccessory } from '../dist/platformMatterServices.js';

class FakeCharacteristic extends EventEmitter {
  constructor(value, writable = false, props = {}) {
    super();
    this.value = value;
    this.writable = writable;
    this.props = props;
    if (writable) {
      this.on('set', () => undefined);
    }
  }

  async handleGetRequest() {
    return this.value;
  }

  async handleSetRequest(value) {
    assert.equal(this.writable, true);
    this.value = value;
    this.emit('change', { newValue: value });
  }
}

function platformWithMatter(characteristics, deviceType = 'Switch', enabledServiceTypes) {
  const registered = [];
  const updates = [];
  const serviceTypes = enabledServiceTypes ?? ({
    LightBulb: ['Lightbulb'],
    Sensor: ['TemperatureSensor', 'HumiditySensor'],
    AirQualitySensor: ['AirQualitySensor'],
  }[deviceType] ?? ['Switch']);
  const service = {
    getCharacteristic(type) {
      return characteristics[type];
    },
  };
  const services = new Map(serviceTypes.map(type => [type, service]));
  const platform = {
    api: {
      isMatterEnabled: () => true,
      matter: {
        deviceTypes: {
          OnOffLight: 'matter-on-off-light',
          DimmableLight: 'matter-dimmable-light',
          ColorTemperatureLight: 'matter-color-temperature-light',
          ExtendedColorLight: 'matter-extended-color-light',
          Fan: 'matter-fan',
          TemperatureSensor: 'matter-temperature-sensor',
          HumiditySensor: 'matter-humidity-sensor',
          AirQualitySensor: 'matter-air-quality-sensor',
        },
        async registerPlatformAccessories(plugin, name, accessories) {
          registered.push({ plugin, name, accessories });
        },
        async updateAccessoryState(uuid, cluster, attributes, partId) {
          updates.push({ uuid, cluster, attributes, ...(partId ? { partId } : {}) });
        },
      },
    },
    Characteristic: {
      On: 'On',
      Active: 'Active',
      RotationSpeed: 'RotationSpeed',
      Brightness: 'Brightness',
      Hue: 'Hue',
      Saturation: 'Saturation',
      ColorTemperature: 'ColorTemperature',
      CurrentTemperature: 'CurrentTemperature',
      CurrentRelativeHumidity: 'CurrentRelativeHumidity',
      AirQuality: 'AirQuality',
      CarbonMonoxideLevel: 'CarbonMonoxideLevel',
    },
    Service: {
      Switch: 'Switch',
      Fanv2: 'Fanv2',
      Lightbulb: 'Lightbulb',
      TemperatureSensor: 'TemperatureSensor',
      HumiditySensor: 'HumiditySensor',
      AirQualitySensor: 'AirQualitySensor',
    },
    log: { debug() {}, warn() {}, error() {} },
  };
  const accessory = {
    UUID: 'switch-uuid',
    displayName: 'Test switch',
    context: {
      device: {
        deviceID: 'switch-uuid',
        deviceType,
        deviceName: 'Test switch',
      },
    },
    getService(type) {
      return services.get(type);
    },
  };

  return { platform, accessory, registered, updates };
}

test('Matter percentage and physical-unit conversions preserve HomeKit values', () => {
  assert.equal(matterValueConversions.homeKitLevelToMatter(0), 1);
  assert.equal(matterValueConversions.matterLevelToHomeKit(0), 0);
  assert.equal(matterValueConversions.homeKitPercentToMatter(0), 10000);
  assert.equal(matterValueConversions.homeKitPercentToMatter(100), 0);
  assert.equal(matterValueConversions.matterPercentToHomeKit(7500), 25);
  assert.equal(matterValueConversions.homeKitTemperatureToMatter(21.5), 2150);
  assert.equal(matterValueConversions.homeKitHumidityToMatter(45.25), 4525);
  assert.equal(matterValueConversions.homeKitIlluminanceToMatter(120), 12000);
  assert.equal(matterValueConversions.homeKitIlluminanceToMatter(100000), 65534);
});

test('Matter-disabled bridges do not register an accessory', async () => {
  const accessory = { context: { device: {} } };
  await registerMatterAccessory({ api: {}, log: {} }, accessory);
});

test('a disabled Homebridge Matter bridge does not register accessories', async () => {
  const { platform, accessory, registered } = platformWithMatter({
    On: new FakeCharacteristic(false, true),
  });
  platform.api.isMatterEnabled = () => false;

  await registerMatterAccessory(platform, accessory);

  assert.equal(registered.length, 0);
});

test('Matter commands reuse HomeKit setters and publish HomeKit state changes', async () => {
  const { platform, accessory, registered, updates } = platformWithMatter({
    On: new FakeCharacteristic(false, true),
  });

  await registerMatterAccessory(platform, accessory);

  const matterAccessory = registered[0].accessories[0];
  assert.equal(matterAccessory.deviceType, 'matter-on-off-light');
  assert.deepEqual(matterAccessory.clusters.onOff, { onOff: false });
  await matterAccessory.handlers.onOff.on();
  await setImmediate();

  assert.equal(await matterAccessory.getState('onOff', 'onOff'), true);
  assert.deepEqual(updates, [{
    uuid: 'switch-uuid',
    cluster: 'onOff',
    attributes: { onOff: true },
  }]);
});

test('Matter state changes are not sent after Homebridge shutdown begins', async () => {
  const on = new FakeCharacteristic(false, true);
  const { platform, accessory, updates } = platformWithMatter({ On: on });

  await registerMatterAccessory(platform, accessory);
  platform.isShuttingDown = true;
  on.emit('change', { newValue: true });
  await setImmediate();

  assert.deepEqual(updates, []);
});

test('Matter teardown rejections stop further updates without warning', async () => {
  const on = new FakeCharacteristic(false, true);
  const { platform, accessory } = platformWithMatter({ On: on });
  let updateAttempts = 0;
  const warnings = [];
  platform.api.matter.updateAccessoryState = async () => {
    updateAttempts += 1;
    throw new Error([
      'Cannot update Matter accessory switch-uuid: Matter is not enabled for this bridge.',
      'It has no active matter configuration to register against (or Homebridge is shutting down).',
    ].join(' '));
  };
  platform.log.warn = (...args) => warnings.push(args);

  await registerMatterAccessory(platform, accessory);
  on.emit('change', { newValue: true });
  await setImmediate();
  on.emit('change', { newValue: false });
  await setImmediate();

  assert.equal(updateAttempts, 1);
  assert.deepEqual(warnings, []);
});

test('lights expose only configured Matter capabilities', async () => {
  const { platform, accessory, registered } = platformWithMatter({
    On: new FakeCharacteristic(false, true),
    Brightness: new FakeCharacteristic(50),
    Hue: new FakeCharacteristic(180),
    Saturation: new FakeCharacteristic(50),
    ColorTemperature: new FakeCharacteristic(250),
  }, 'LightBulb');

  await registerMatterAccessory(platform, accessory);

  const matterAccessory = registered[0].accessories[0];
  assert.equal(matterAccessory.deviceType, 'matter-on-off-light');
  assert.deepEqual(matterAccessory.clusters, { onOff: { onOff: false } });
  assert.equal(matterAccessory.handlers.colorControl, undefined);
});

test('dimmable lights use the matching Matter device type', async () => {
  const { platform, accessory, registered } = platformWithMatter({
    On: new FakeCharacteristic(false, true),
    Brightness: new FakeCharacteristic(50, true),
    Hue: new FakeCharacteristic(180),
    Saturation: new FakeCharacteristic(50),
    ColorTemperature: new FakeCharacteristic(250),
  }, 'LightBulb');

  await registerMatterAccessory(platform, accessory);

  const matterAccessory = registered[0].accessories[0];
  assert.equal(matterAccessory.deviceType, 'matter-dimmable-light');
  assert.ok(matterAccessory.clusters.levelControl);
  assert.equal(matterAccessory.clusters.colorControl, undefined);
});

test('color lights select a Matter type that matches their writable HomeKit capabilities', async () => {
  const { platform, accessory, registered } = platformWithMatter({
    On: new FakeCharacteristic(false, true),
    Brightness: new FakeCharacteristic(50, true),
    Hue: new FakeCharacteristic(180, true),
    Saturation: new FakeCharacteristic(50, true),
    ColorTemperature: new FakeCharacteristic(250),
  }, 'LightBulb');

  await registerMatterAccessory(platform, accessory);

  const matterAccessory = registered[0].accessories[0];
  assert.equal(matterAccessory.deviceType, 'matter-extended-color-light');
  assert.ok(matterAccessory.clusters.colorControl);
  assert.equal(matterAccessory.clusters.colorControl.colorMode, 0);
  assert.ok(matterAccessory.clusters.levelControl);
});

test('color-temperature lights use the matching Matter device type', async () => {
  const { platform, accessory, registered } = platformWithMatter({
    On: new FakeCharacteristic(false, true),
    Brightness: new FakeCharacteristic(50, true),
    Hue: new FakeCharacteristic(180),
    Saturation: new FakeCharacteristic(50),
    ColorTemperature: new FakeCharacteristic(140, true, { minValue: 140, maxValue: 500 }),
  }, 'LightBulb');

  await registerMatterAccessory(platform, accessory);

  const matterAccessory = registered[0].accessories[0];
  assert.equal(matterAccessory.deviceType, 'matter-color-temperature-light');
  assert.ok(matterAccessory.clusters.colorControl);
  assert.deepEqual(matterAccessory.clusters.colorControl, {
    colorMode: 2,
    colorTempPhysicalMinMireds: 140,
    colorTempPhysicalMaxMireds: 500,
    coupleColorTempToLevelMinMireds: 140,
    colorTemperatureMireds: 140,
  });
  assert.ok(matterAccessory.clusters.levelControl);
});

test('fans provide the required Matter fan mode sequence', async () => {
  const { platform, accessory, registered } = platformWithMatter({
    Active: new FakeCharacteristic(true, true),
    RotationSpeed: new FakeCharacteristic(50, true),
  }, 'Fan', ['Fanv2']);

  await registerMatterAccessory(platform, accessory);

  const matterAccessory = registered[0].accessories[0];
  assert.equal(matterAccessory.deviceType, 'matter-fan');
  assert.equal(matterAccessory.clusters.fanControl.fanModeSequence, 5);
});

test('temperature and humidity measurements use separate Matter endpoints', async () => {
  const temperature = new FakeCharacteristic(18.2);
  const humidity = new FakeCharacteristic(43.25);
  const { platform, accessory, registered, updates } = platformWithMatter({
    CurrentTemperature: temperature,
    CurrentRelativeHumidity: humidity,
  }, 'Sensor');

  await registerMatterAccessory(platform, accessory);

  const matterAccessory = registered[0].accessories[0];
  assert.equal(matterAccessory.deviceType, 'matter-temperature-sensor');
  assert.deepEqual(matterAccessory.clusters, {
    temperatureMeasurement: { measuredValue: 1820 },
  });
  assert.equal(matterAccessory.parts[0].deviceType, 'matter-humidity-sensor');
  assert.deepEqual(matterAccessory.parts[0].clusters, {
    relativeHumidityMeasurement: { measuredValue: 4325 },
  });

  humidity.emit('change', { newValue: 47.5 });
  await setImmediate();
  assert.deepEqual(updates, [{
    uuid: 'switch-uuid',
    cluster: 'relativeHumidityMeasurement',
    attributes: { measuredValue: 4750 },
    partId: 'humidity',
  }]);
});

test('humidity-only sensors use the HumiditySensor Matter device type', async () => {
  const { platform, accessory, registered } = platformWithMatter({
    CurrentRelativeHumidity: new FakeCharacteristic(43.25),
  }, 'Sensor', ['HumiditySensor']);

  await registerMatterAccessory(platform, accessory);

  const matterAccessory = registered[0].accessories[0];
  assert.equal(matterAccessory.deviceType, 'matter-humidity-sensor');
  assert.deepEqual(matterAccessory.clusters, {
    relativeHumidityMeasurement: { measuredValue: 4325 },
  });
});

test('air-quality accessories do not expose unsupported concentration clusters', async () => {
  const carbonMonoxideLevel = new FakeCharacteristic(3);
  const { platform, accessory, registered, updates } = platformWithMatter({
    AirQuality: new FakeCharacteristic(2),
    CarbonMonoxideLevel: carbonMonoxideLevel,
  }, 'AirQualitySensor');

  await registerMatterAccessory(platform, accessory);

  const matterAccessory = registered[0].accessories[0];
  assert.deepEqual(matterAccessory.clusters, { airQuality: { airQuality: 1 } });
  carbonMonoxideLevel.emit('change', { newValue: 4 });
  await setImmediate();
  assert.deepEqual(updates, []);
});

test('device types without a Matter mapping stay HomeKit-only', async () => {
  const { platform, accessory, registered } = platformWithMatter({});
  accessory.context.device.deviceType = 'Battery';

  await registerMatterAccessory(platform, accessory);

  assert.equal(registered.length, 0);
});

test('actuators without a writable HomeKit setter stay HomeKit-only', async () => {
  const { platform, accessory, registered } = platformWithMatter({
    On: new FakeCharacteristic(false),
  });

  await registerMatterAccessory(platform, accessory);

  assert.equal(registered.length, 0);
});
