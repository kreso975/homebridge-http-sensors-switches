import type {
  Characteristic,
  CharacteristicValue,
  MatterAccessory,
  MatterAPI,
  PlatformAccessory,
  Service,
  WithUUID,
} from 'homebridge';
import type { HttpSensorsAndSwitchesHomebridgePlatform } from './platform.js';
import { PLATFORM_NAME, PLUGIN_NAME } from './settings.js';

type DeviceConfig = Record<string, unknown> & {
  deviceID: string;
  deviceType: string;
  deviceName: string;
  deviceManufacturer?: string;
  deviceModel?: string;
  deviceSerialNumber?: string;
  deviceFirmwareVersion?: string;
};

type MatterDeviceType = keyof MatterAPI['deviceTypes'];
type MatterValue = (value: unknown) => unknown;

interface StateBinding {
  cluster: string;
  attribute: string;
  characteristic: Characteristic;
  toMatter: MatterValue;
  partId?: string;
}

interface CommandBinding {
  cluster: string;
  command: string;
  characteristics: Characteristic[];
  values: (args: unknown) => CharacteristicValue[];
}

interface MatterPartMapping {
  id: string;
  displayName: string;
  deviceType: MatterDeviceType;
  clusters: Record<string, Record<string, unknown>>;
}

interface MatterMapping {
  deviceType: MatterDeviceType;
  bindings: StateBinding[];
  commands: CommandBinding[];
  defaults: Record<string, Record<string, unknown>>;
  parts: MatterPartMapping[];
}

const matterDeviceTypes: Partial<Record<string, MatterDeviceType>> = {
  Switch: 'OnOffLight',
  Outlet: 'OnOffOutlet',
  LightBulb: 'OnOffLight',
  Sensor: 'TemperatureSensor',
  Fan: 'Fan',
  MotionSensor: 'MotionSensor',
  ContactSensor: 'ContactSensor',
  LightSensor: 'LightSensor',
  SmokeSensor: 'SmokeSensor',
  OccupancySensor: 'MotionSensor',
  AirQualitySensor: 'AirQualitySensor',
  DoorOpener: 'Closure',
  GarageDoorOpener: 'Closure',
  Window: 'Closure',
  WindowCovering: 'WindowCovering',
  Valve: 'WaterValve',
};

function numericValue(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function closureCurrentPosition(deviceType: string, value: unknown): number {
  const position = numericValue(value);
  if (position === null) {
    return 2;
  }
  if (deviceType === 'GarageDoorOpener') {
    if (position === 1) {
      return 0;
    }
    if (position === 0) {
      return 1;
    }
    return 2;
  }
  if (position <= 0) {
    return 0;
  }
  if (position >= 100) {
    return 1;
  }
  return 2;
}

function closureTargetPosition(deviceType: string, value: unknown): number {
  const position = numericValue(value) ?? 0;
  if (deviceType === 'GarageDoorOpener') {
    return position === 1 ? 0 : 1;
  }
  return position <= 0 ? 0 : 1;
}

function closureMatterPositionToHomeKit(deviceType: string, position: number): number {
  if (deviceType === 'GarageDoorOpener') {
    return position === 0 ? 1 : 0;
  }
  return position === 0 ? 0 : 100;
}

export const matterValueConversions = {
  homeKitLevelToMatter(value: unknown): number | null {
    const number = numericValue(value);
    return number === null ? null : Math.max(1, Math.round(clamp(number, 0, 100) * 254 / 100));
  },
  matterLevelToHomeKit(value: unknown): number {
    return Math.round(clamp(numericValue(value) ?? 1, 1, 254) * 100 / 254);
  },
  homeKitPercentToMatter(value: unknown): number | null {
    const number = numericValue(value);
    return number === null ? null : Math.round((100 - clamp(number, 0, 100)) * 100);
  },
  matterPercentToHomeKit(value: unknown): number {
    return 100 - Math.round(clamp(numericValue(value) ?? 0, 0, 10000) / 100);
  },
  homeKitTemperatureToMatter(value: unknown): number | null {
    const number = numericValue(value);
    return number === null ? null : Math.round(number * 100);
  },
  matterTemperatureToHomeKit(value: unknown): number {
    return (numericValue(value) ?? 0) / 100;
  },
  homeKitHumidityToMatter(value: unknown): number | null {
    const number = numericValue(value);
    return number === null ? null : Math.round(clamp(number, 0, 100) * 100);
  },
  matterHumidityToHomeKit(value: unknown): number {
    return clamp(numericValue(value) ?? 0, 0, 10000) / 100;
  },
  homeKitIlluminanceToMatter(value: unknown): number | null {
    const number = numericValue(value);
    return number === null ? null : Math.min(65534, Math.round(Math.max(0, number) * 100));
  },
  matterIlluminanceToHomeKit(value: unknown): number {
    return Math.max(0, numericValue(value) ?? 0) / 100;
  },
};

function asBoolean(value: unknown): boolean {
  return value === true || value === 1;
}

function hasSetHandler(value: Characteristic | undefined): value is Characteristic {
  return value !== undefined && value.listenerCount('set') > 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function numericArgument(args: unknown, key: string): number {
  if (!isRecord(args) || !(key in args)) {
    throw new Error(`Matter command is missing numeric argument: ${key}`);
  }
  const value = args[key];
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`Matter command argument ${key} must be a finite number`);
  }
  return value;
}

function characteristic(
  service: Service | undefined,
  characteristicType: WithUUID<new () => Characteristic>,
): Characteristic | undefined {
  return service?.getCharacteristic(characteristicType);
}

function addState(
  bindings: StateBinding[],
  service: Service | undefined,
  characteristicType: WithUUID<new () => Characteristic>,
  cluster: string,
  attribute: string,
  toMatter: MatterValue = value => value,
  partId?: string,
): Characteristic | undefined {
  const value = characteristic(service, characteristicType);
  if (value) {
    bindings.push({ cluster, attribute, characteristic: value, toMatter, partId });
  }
  return value;
}

function addCommand(
  commands: CommandBinding[],
  cluster: string,
  command: string,
  characteristics: Array<Characteristic | undefined>,
  values: (args: unknown) => CharacteristicValue[],
): void {
  if (characteristics.every((value): value is Characteristic => value !== undefined)) {
    commands.push({ cluster, command, characteristics, values });
  }
}

function serviceFor(
  accessory: PlatformAccessory,
  serviceType: WithUUID<typeof Service>,
): Service | undefined {
  return accessory.getService(serviceType);
}

function buildBindings(
  platform: HttpSensorsAndSwitchesHomebridgePlatform,
  accessory: PlatformAccessory,
  device: DeviceConfig,
): MatterMapping | undefined {
  let deviceType = matterDeviceTypes[device.deviceType];
  if (!deviceType) {
    return;
  }

  const { Characteristic: C, Service: S } = platform;
  const bindings: StateBinding[] = [];
  const commands: CommandBinding[] = [];
  const defaults: Record<string, Record<string, unknown>> = {};
  const parts: MatterPartMapping[] = [];
  const addDefault = (cluster: string, attributes: Record<string, unknown>) => {
    defaults[cluster] = { ...defaults[cluster], ...attributes };
  };
  const add = (
    service: Service | undefined,
    characteristicType: WithUUID<new () => Characteristic>,
    cluster: string,
    attribute: string,
    toMatter?: MatterValue,
    partId?: string,
  ) => addState(bindings, service, characteristicType, cluster, attribute, toMatter, partId);

  switch (device.deviceType) {
  case 'Switch': {
    const service = serviceFor(accessory, S.Switch);
    const onCharacteristic = characteristic(service, C.On);
    if (!hasSetHandler(onCharacteristic)) {
      return;
    }
    const on = add(service, C.On, 'onOff', 'onOff', asBoolean);
    addCommand(commands, 'onOff', 'on', [on], () => [true]);
    addCommand(commands, 'onOff', 'off', [on], () => [false]);
    break;
  }
  case 'Outlet': {
    const service = serviceFor(accessory, S.Outlet);
    const onCharacteristic = characteristic(service, C.On);
    if (!hasSetHandler(onCharacteristic)) {
      return;
    }
    const on = add(service, C.On, 'onOff', 'onOff', asBoolean);
    addCommand(commands, 'onOff', 'on', [on], () => [true]);
    addCommand(commands, 'onOff', 'off', [on], () => [false]);
    break;
  }
  case 'LightBulb': {
    const service = serviceFor(accessory, S.Lightbulb);
    const onCharacteristic = characteristic(service, C.On);
    if (!hasSetHandler(onCharacteristic)) {
      return;
    }
    const brightnessCharacteristic = characteristic(service, C.Brightness);
    const hasBrightness = hasSetHandler(brightnessCharacteristic);
    const hueCharacteristic = characteristic(service, C.Hue);
    const saturationCharacteristic = characteristic(service, C.Saturation);
    const hasHueSaturation = hasSetHandler(hueCharacteristic) && hasSetHandler(saturationCharacteristic);
    const colorTemperatureCharacteristic = characteristic(service, C.ColorTemperature);
    const hasColorTemperature = hasSetHandler(colorTemperatureCharacteristic);

    if (hasHueSaturation || hasColorTemperature) {
      addDefault('colorControl', {
        colorMode: hasHueSaturation ? 0 : 2,
      });
    }

    if (hasColorTemperature) {
      const minMireds = colorTemperatureCharacteristic.props.minValue;
      const maxMireds = colorTemperatureCharacteristic.props.maxValue;
      addDefault('colorControl', {
        colorTempPhysicalMinMireds: typeof minMireds === 'number' ? Math.max(1, minMireds) : 1,
        colorTempPhysicalMaxMireds: typeof maxMireds === 'number' ? Math.min(65279, maxMireds) : 65279,
        coupleColorTempToLevelMinMireds: typeof minMireds === 'number' ? Math.max(1, minMireds) : 1,
      });
    }

    deviceType = hasHueSaturation && hasBrightness
      ? 'ExtendedColorLight'
      : hasColorTemperature && hasBrightness
        ? 'ColorTemperatureLight'
        : hasBrightness
          ? 'DimmableLight'
          : 'OnOffLight';

    const on = add(service, C.On, 'onOff', 'onOff', asBoolean);
    const brightness = hasBrightness
      ? add(
        service,
        C.Brightness,
        'levelControl',
        'currentLevel',
        matterValueConversions.homeKitLevelToMatter,
      )
      : undefined;
    const hue = hasHueSaturation
      ? add(service, C.Hue, 'colorControl', 'currentHue', value => {
        const number = numericValue(value);
        return number === null ? null : Math.round(clamp(number, 0, 360) * 254 / 360);
      })
      : undefined;
    const saturation = hasHueSaturation
      ? add(service, C.Saturation, 'colorControl', 'currentSaturation', value => {
        const number = numericValue(value);
        return number === null ? null : Math.round(clamp(number, 0, 100) * 254 / 100);
      })
      : undefined;
    const colorTemperature = hasColorTemperature && hasBrightness
      ? add(service, C.ColorTemperature, 'colorControl', 'colorTemperatureMireds')
      : undefined;

    addCommand(commands, 'onOff', 'on', [on], () => [true]);
    addCommand(commands, 'onOff', 'off', [on], () => [false]);
    addCommand(commands, 'levelControl', 'moveToLevel', [brightness], args => [
      matterValueConversions.matterLevelToHomeKit(numericArgument(args, 'level')),
    ]);
    addCommand(commands, 'colorControl', 'moveToHueAndSaturationLogic', [hue, saturation], args => [
      Math.round(numericArgument(args, 'hue') * 360 / 254),
      Math.round(numericArgument(args, 'saturation') * 100 / 254),
    ]);
    addCommand(commands, 'colorControl', 'moveToHueLogic', [hue], args => [
      Math.round(numericArgument(args, 'targetHue') * 360 / 254),
    ]);
    addCommand(commands, 'colorControl', 'moveToSaturationLogic', [saturation], args => [
      Math.round(numericArgument(args, 'targetSaturation') * 100 / 254),
    ]);
    addCommand(commands, 'colorControl', 'moveToColorTemperatureLogic', [colorTemperature], args => [
      numericArgument(args, 'colorTemperatureMireds'),
    ]);
    break;
  }
  case 'Sensor': {
    const temperatureService = serviceFor(accessory, S.TemperatureSensor);
    const humidityService = serviceFor(accessory, S.HumiditySensor);
    add(
      temperatureService,
      C.CurrentTemperature,
      'temperatureMeasurement',
      'measuredValue',
      matterValueConversions.homeKitTemperatureToMatter,
    );
    if (temperatureService && humidityService) {
      const humidityPartId = 'humidity';
      parts.push({
        id: humidityPartId,
        displayName: `${device.deviceName} Humidity`,
        deviceType: 'HumiditySensor',
        clusters: {},
      });
      add(
        humidityService,
        C.CurrentRelativeHumidity,
        'relativeHumidityMeasurement',
        'measuredValue',
        matterValueConversions.homeKitHumidityToMatter,
        humidityPartId,
      );
    } else if (humidityService) {
      deviceType = 'HumiditySensor';
      add(
        humidityService,
        C.CurrentRelativeHumidity,
        'relativeHumidityMeasurement',
        'measuredValue',
        matterValueConversions.homeKitHumidityToMatter,
      );
    }
    break;
  }
  case 'Fan': {
    const service = serviceFor(accessory, S.Fanv2);
    const activeCharacteristic = characteristic(service, C.Active);
    if (!hasSetHandler(activeCharacteristic)) {
      return;
    }
    addDefault('fanControl', { fanModeSequence: 5 });
    const active = add(service, C.Active, 'fanControl', 'fanMode', value => asBoolean(value) ? 3 : 0);
    const speedCharacteristic = characteristic(service, C.RotationSpeed);
    const speed = hasSetHandler(speedCharacteristic)
      ? add(service, C.RotationSpeed, 'fanControl', 'percentCurrent')
      : undefined;
    if (speed) {
      addState(bindings, service, C.RotationSpeed, 'fanControl', 'percentSetting');
    }
    addCommand(commands, 'fanControl', 'fanModeChange', [active], args => [
      numericArgument(args, 'fanMode') === 0 ? 0 : 1,
    ]);
    addCommand(commands, 'fanControl', 'percentSettingChange', [speed], args => [
      numericArgument(args, 'percentSetting'),
    ]);
    break;
  }
  case 'MotionSensor':
  case 'OccupancySensor': {
    const service = serviceFor(accessory, S[device.deviceType]);
    add(service, device.deviceType === 'MotionSensor' ? C.MotionDetected : C.OccupancyDetected, 'occupancySensing', 'occupancy', value => ({
      occupied: asBoolean(value),
    }));
    addDefault('occupancySensing', { occupancySensorType: 0 });
    break;
  }
  case 'ContactSensor': {
    const service = serviceFor(accessory, S.ContactSensor);
    add(service, C.ContactSensorState, 'booleanState', 'stateValue', value => Number(value) === 1);
    break;
  }
  case 'LightSensor': {
    const service = serviceFor(accessory, S.LightSensor);
    add(
      service,
      C.CurrentAmbientLightLevel,
      'illuminanceMeasurement',
      'measuredValue',
      matterValueConversions.homeKitIlluminanceToMatter,
    );
    break;
  }
  case 'SmokeSensor': {
    const service = serviceFor(accessory, S.SmokeSensor);
    addDefault('smokeCoAlarm', { expressedState: 0, smokeState: 0 });
    add(service, C.SmokeDetected, 'smokeCoAlarm', 'smokeState', value => Number(value) === 1 ? 1 : 0);
    add(service, C.SmokeDetected, 'smokeCoAlarm', 'expressedState', value => Number(value) === 1 ? 1 : 0);
    break;
  }
  case 'AirQualitySensor': {
    const service = serviceFor(accessory, S.AirQualitySensor);
    add(service, C.AirQuality, 'airQuality', 'airQuality', value => {
      const airQuality = numericValue(value);
      if (airQuality === null) {
        return 0;
      }
      return [0, 1, 1, 2, 4, 5][clamp(Math.round(airQuality), 0, 5)];
    });
    break;
  }
  case 'DoorOpener':
  case 'GarageDoorOpener':
  case 'Window': {
    const service = serviceFor(accessory, {
      DoorOpener: S.Door,
      GarageDoorOpener: S.GarageDoorOpener,
      Window: S.Window,
    }[device.deviceType]);
    const currentType = device.deviceType === 'GarageDoorOpener' ? C.CurrentDoorState : C.CurrentPosition;
    const targetType = device.deviceType === 'GarageDoorOpener' ? C.TargetDoorState : C.TargetPosition;
    if (!hasSetHandler(characteristic(service, targetType))) {
      return;
    }
    add(service, currentType, 'closureControl', 'overallCurrentState', value => {
      const position = closureCurrentPosition(device.deviceType, value);
      return { position, secureState: position === 0 };
    });
    const target = add(service, targetType, 'closureControl', 'overallTargetState', value => ({
      position: closureTargetPosition(device.deviceType, value),
    }));
    const movement = characteristic(
      service,
      device.deviceType === 'GarageDoorOpener' ? C.CurrentDoorState : C.PositionState,
    );
    if (movement) {
      addState(bindings, service, device.deviceType === 'GarageDoorOpener' ? C.CurrentDoorState : C.PositionState, 'closureControl', 'mainState', value => (
        device.deviceType === 'GarageDoorOpener'
          ? Number(value) === 2 || Number(value) === 3 ? 1 : 0
          : Number(value) === 0 || Number(value) === 1 ? 1 : 0
      ));
    }
    addDefault('closureControl', { currentErrorList: [] });
    addCommand(commands, 'closureControl', 'moveTo', [target], args => [
      closureMatterPositionToHomeKit(device.deviceType, numericArgument(args, 'position')),
    ]);
    break;
  }
  case 'WindowCovering': {
    const service = serviceFor(accessory, S.WindowCovering);
    const targetCharacteristic = characteristic(service, C.TargetPosition);
    if (!hasSetHandler(targetCharacteristic)) {
      return;
    }
    const target = add(
      service,
      C.TargetPosition,
      'windowCovering',
      'targetPositionLiftPercent100ths',
      matterValueConversions.homeKitPercentToMatter,
    );
    add(
      service,
      C.CurrentPosition,
      'windowCovering',
      'currentPositionLiftPercent100ths',
      matterValueConversions.homeKitPercentToMatter,
    );
    addDefault('windowCovering', {
      configStatus: {
        operational: true,
        online: true,
        liftPositionAware: true,
        tiltPositionAware: false,
      },
    });
    addCommand(commands, 'windowCovering', 'goToLiftPercentage', [target], args => [
      matterValueConversions.matterPercentToHomeKit(numericArgument(args, 'liftPercent100ths')),
    ]);
    addCommand(commands, 'windowCovering', 'upOrOpen', [target], () => [100]);
    addCommand(commands, 'windowCovering', 'downOrClose', [target], () => [0]);
    addCommand(commands, 'windowCovering', 'stopMotion', [characteristic(service, C.HoldPosition)], () => [true]);
    break;
  }
  case 'Valve': {
    const service = serviceFor(accessory, S.Valve);
    const activeCharacteristic = characteristic(service, C.Active);
    if (!hasSetHandler(activeCharacteristic)) {
      return;
    }
    const active = add(service, C.Active, 'valveConfigurationAndControl', 'currentState', value => asBoolean(value) ? 1 : 0);
    if (active) {
      addState(bindings, service, C.Active, 'valveConfigurationAndControl', 'targetState', value => asBoolean(value) ? 1 : 0);
    }
    addDefault('valveConfigurationAndControl', {
      valveType: 0,
      remainingDuration: null,
      openDuration: null,
      defaultOpenDuration: null,
    });
    addCommand(commands, 'valveConfigurationAndControl', 'open', [active], () => [true]);
    addCommand(commands, 'valveConfigurationAndControl', 'close', [active], () => [false]);
    break;
  }
  }

  if (bindings.length === 0) {
    return;
  }
  return { deviceType, bindings, commands, defaults, parts };
}

function matterAccessory(
  platform: HttpSensorsAndSwitchesHomebridgePlatform,
  accessory: PlatformAccessory,
  device: DeviceConfig,
  mapping: MatterMapping,
  api: MatterAPI,
): MatterAccessory {
  const clusters = { ...mapping.defaults };
  const partClusters = new Map(
    mapping.parts.map(part => [part.id, { ...part.clusters }]),
  );
  const handlers: NonNullable<MatterAccessory['handlers']> = {};

  for (const binding of mapping.bindings) {
    const targetClusters = binding.partId ? partClusters.get(binding.partId) : clusters;
    if (!targetClusters) {
      throw new Error(`Matter state binding references unknown part: ${binding.partId}`);
    }
    const attributes = targetClusters[binding.cluster] ?? {};
    attributes[binding.attribute] = binding.toMatter(binding.characteristic.value);
    targetClusters[binding.cluster] = attributes;
  }

  for (const command of mapping.commands) {
    if (command.characteristics.some(item => item.listenerCount('set') === 0)) {
      continue;
    }
    const clusterHandlers = (handlers[command.cluster] ?? {}) as Record<string, (args: unknown) => Promise<void>>;
    clusterHandlers[command.command] = async args => {
      const values = command.values(args);
      for (const [index, item] of command.characteristics.entries()) {
        await item.handleSetRequest(values[index]);
      }
    };
    handlers[command.cluster] = clusterHandlers;
  }

  const matterAccessory: MatterAccessory = {
    UUID: accessory.UUID,
    displayName: device.deviceName || accessory.displayName,
    deviceType: api.deviceTypes[mapping.deviceType],
    manufacturer: device.deviceManufacturer || 'Unknown',
    model: device.deviceModel || device.deviceType,
    serialNumber: device.deviceSerialNumber || accessory.UUID,
    firmwareRevision: device.deviceFirmwareVersion || '0.0',
    context: { deviceID: device.deviceID, deviceType: device.deviceType },
    clusters,
    handlers,
    ...(mapping.parts.length > 0 ? {
      parts: mapping.parts.map(part => ({
        id: part.id,
        displayName: part.displayName,
        deviceType: api.deviceTypes[part.deviceType],
        clusters: partClusters.get(part.id) ?? part.clusters,
      })),
    } : {}),
    getState: async (cluster, attribute) => {
      const binding = mapping.bindings.find(item => item.cluster === cluster && item.attribute === attribute);
      if (!binding) {
        return clusters[cluster]?.[attribute];
      }
      const value = await binding.characteristic.handleGetRequest();
      return binding.toMatter(value);
    },
  };

  for (const binding of mapping.bindings) {
    binding.characteristic.on('change', change => {
      if (platform.isShuttingDown || platform.isMatterUnavailable || !platform.api.isMatterEnabled?.()) {
        return;
      }
      void api.updateAccessoryState(accessory.UUID, binding.cluster, {
        [binding.attribute]: binding.toMatter(change.newValue),
      }, binding.partId).catch(error => {
        if (platform.isShuttingDown || !platform.api.isMatterEnabled?.()) {
          return;
        }
        const message = error instanceof Error ? error.message : String(error);
        if (
          message.includes('Matter is not enabled for this bridge.')
          && message.includes('or Homebridge is shutting down')
        ) {
          platform.isMatterUnavailable = true;
          return;
        }
        platform.log.warn(`${device.deviceName}: Failed to update Matter state (${binding.cluster}.${binding.attribute}): ${message}`);
      });
    });
  }

  return matterAccessory;
}

function accessoryDeviceConfig(accessory: PlatformAccessory): DeviceConfig {
  return accessory.context.device;
}

export async function registerMatterAccessory(
  platform: HttpSensorsAndSwitchesHomebridgePlatform,
  accessory: PlatformAccessory,
  device: DeviceConfig = accessoryDeviceConfig(accessory),
): Promise<void> {
  if (!platform.api.isMatterEnabled?.()) {
    return;
  }

  const api = platform.api.matter;
  if (!api) {
    return;
  }

  const mapping = buildBindings(platform, accessory, device);
  if (!mapping) {
    platform.log.debug(`${device.deviceName}: No compatible Matter mapping or writable HomeKit handler; keeping the accessory HomeKit-only.`);
    return;
  }

  await api.registerPlatformAccessories(
    PLUGIN_NAME,
    PLATFORM_NAME,
    [matterAccessory(platform, accessory, device, mapping, api)],
  );
}
