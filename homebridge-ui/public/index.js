export const DEVICE_TYPES = [
  ['Sensor', 'Temperature & Humidity Sensor'],
  ['Switch', 'Switch'],
  ['Outlet', 'Outlet'],
  ['LightBulb', 'Light Bulb'],
  ['Fan', 'Fan'],
  ['MotionSensor', 'Motion Sensor'],
  ['ContactSensor', 'Contact Sensor'],
  ['Battery', 'Battery'],
  ['LightSensor', 'Light Sensor'],
  ['AirQualitySensor', 'Air Quality'],
  ['CarbonDioxideSensor', 'Carbon Dioxide Sensor'],
  ['SmokeSensor', 'Smoke Sensor'],
  ['OccupancySensor', 'Occupancy Sensor'],
  ['DoorOpener', 'Door'],
  ['GarageDoorOpener', 'Garage Door'],
  ['Window', 'Window'],
  ['WindowCovering', 'Window Covering'],
  ['Valve', 'Valve'],
];

const BASE_FIELD_KEYS = new Set([
  'enableLogging', 'deviceType', 'deviceID', 'deviceName',
  'deviceManufacturer', 'deviceModel', 'deviceSerialNumber', 'deviceFirmwareVersion',
]);

const HTTP_FIELD_KEYS = new Set([
  'ignoreHttpsCertErrors', 'trustedCert', 'urlON', 'urlOFF', 'urlStatus',
  'sensorUrl', 'urlLightBulbControl', 'urlDeviceControl', 'methodUpdate',
  'updateInterval', 'sharedPolling', 'sharedPollingId', 'sharedPollingInterval',
]);

const MQTT_CONNECTION_FIELD_KEYS = new Set([
  'devices[].mqttReconnectInterval',
  'devices[].mqttBroker',
  'devices[].mqttPort',
  'devices[].mqttUsername',
  'devices[].mqttPassword',
]);

const DISCORD_SETTING_FIELD_KEYS = new Set([
  'devices[].discordWebhook',
  'devices[].discordUsername',
  'devices[].discordAvatar',
  'devices[].discordMessage',
]);

const CUSTOM_FIELD_GROUPS = [
  {
    fields: MQTT_CONNECTION_FIELD_KEYS,
    containerClass: 'mqtt-connection-fields',
    fieldClass: 'mqtt-connection-field',
  },
  {
    fields: DISCORD_SETTING_FIELD_KEYS,
    containerClass: 'discord-settings-fields',
    fieldClass: 'discord-settings-field',
  },
];

export function getAllowedDeviceFields(pluginSchema, device) {
  const properties = pluginSchema?.schema?.properties?.devices?.items?.properties;
  const layout = pluginSchema?.layout;
  if (!properties || !Array.isArray(layout)) {
    throw new Error('Plugin configuration schema is missing device properties or layout.');
  }

  const allowed = [];
  const visit = (item, parentsMatch = true) => {
    if (typeof item === 'string') {
      const fieldMatch = item.match(/^devices\[\]\.(.+)$/);
      if (parentsMatch && fieldMatch && properties[fieldMatch[1]]) {
        allowed.push(fieldMatch[1]);
      }
      return;
    }

    if (!item || typeof item !== 'object') {
      return;
    }

    const conditionMatch = parentsMatch && matchesSchemaCondition(item.condition, device);
    const fieldMatch = typeof item.key === 'string' && item.key.match(/^devices\[\]\.(.+)$/);
    if (conditionMatch && fieldMatch && properties[fieldMatch[1]]) {
      allowed.push(fieldMatch[1]);
    }

    if (Array.isArray(item.items)) {
      item.items.forEach(child => visit(child, conditionMatch));
    }
  };

  layout.forEach(item => visit(item));
  return [...new Set(allowed)];
}

function matchesSchemaCondition(condition, device) {
  if (!condition) {
    return true;
  }

  const body = condition.functionBody;
  if (typeof body !== 'string') {
    throw new Error('Unsupported device field condition in plugin configuration schema.');
  }

  const typeMatch = body.match(/model\.devices\[arrayIndices\]\.deviceType\s*===\s*'([^']+)'/);
  if (typeMatch) {
    return device.deviceType === typeMatch[1];
  }

  const useRgbCondition = getUseRgbCondition(condition);
  if (useRgbCondition !== undefined) {
    return Boolean(device.useRGB) === useRgbCondition;
  }

  throw new Error(`Unsupported device field condition: ${body}`);
}

function getUseRgbCondition(condition) {
  const body = condition?.functionBody;
  if (typeof body !== 'string') {
    return undefined;
  }

  const match = body.match(/(!)?model\.devices\[arrayIndices\]\.useRGB/);
  return match ? !match[1] : undefined;
}

function getFieldDefinition(key, properties) {
  const property = properties[key];
  const type = key === 'deviceType'
    ? 'deviceType'
    : key === 'trustedCert'
      ? 'textarea'
      : key === 'mqttPassword'
        ? 'password'
        : property.type === 'boolean'
          ? 'boolean'
          : property.type === 'number' || property.type === 'integer'
            ? 'number'
            : 'text';

  return [key, property.title || key, type];
}

export function groupDeviceFields(pluginSchema, device) {
  const properties = pluginSchema?.schema?.properties?.devices?.items?.properties;
  const fields = getAllowedDeviceFields(pluginSchema, device)
    .map(key => getFieldDefinition(key, properties));

  return {
    identity: fields.filter(([key]) => BASE_FIELD_KEYS.has(key)),
    http: fields.filter(([key]) => HTTP_FIELD_KEYS.has(key)),
    mqtt: fields.filter(([key]) => key.startsWith('mqtt')),
    discord: fields.filter(([key]) => key.startsWith('discord')),
    state: fields.filter(([key]) =>
      !BASE_FIELD_KEYS.has(key)
      && !HTTP_FIELD_KEYS.has(key)
      && !key.startsWith('mqtt')
      && !key.startsWith('discord')),
  };
}

export function normalizeConfigBlocks(configBlocks) {
  if (!Array.isArray(configBlocks) || configBlocks.length === 0) {
    return [{
      platform: 'HttpSensorsAndSwitches',
      name: 'Http Sensors and Switches',
      description: '',
      devices: [],
    }];
  }

  return configBlocks.map(block => ({
    ...block,
    devices: Array.isArray(block.devices) ? block.devices : [],
  }));
}

export function validateDevices(devices) {
  const errors = [];
  const ids = new Map();

  devices.forEach((device, index) => {
    const label = device.deviceName || `Device ${index + 1}`;
    if (!device.deviceType) {
      errors.push(`${label}: Device type is required.`);
    }
    if (!device.deviceID) {
      errors.push(`${label}: Device ID is required.`);
    }
    if (!device.deviceName) {
      errors.push(`${label}: Device name is required.`);
    }
    if (device.deviceID) {
      const existing = ids.get(device.deviceID);
      if (existing !== undefined) {
        errors.push(`Device ID "${device.deviceID}" is used by both ${devices[existing].deviceName || `Device ${existing + 1}`} and ${label}.`);
      } else {
        ids.set(device.deviceID, index);
      }
    }
  });

  return errors;
}

export function createDevice() {
  return {
    deviceType: 'Switch',
    enableLogging: true,
    deviceID: '',
    deviceName: '',
  };
}

let configBlocks = [];
let pluginSchema;
let blockIndex = 0;
let selectedDeviceIndex = -1;
let deleteConfirmationOpen = false;
let configUpdateTimer;

function status(message, kind = '') {
  const element = document.getElementById('status');
  element.textContent = message;
  element.className = `status${kind ? ` ${kind}` : ''}`;
}

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll(String.fromCharCode(39), '&#039;');
}

function getCurrentBlock() {
  return configBlocks[blockIndex];
}

async function updateConfigInHomebridge() {
  if (configUpdateTimer !== undefined) {
    window.clearTimeout(configUpdateTimer);
    configUpdateTimer = undefined;
  }
  if (typeof window.homebridge?.updatePluginConfig !== 'function') {
    throw new Error('Homebridge UI does not provide the plugin configuration update API.');
  }
  await window.homebridge.updatePluginConfig(configBlocks);
}

function syncConfigImmediately() {
  void updateConfigInHomebridge().catch(error => {
    status(`Could not update configuration for Homebridge Save: ${error instanceof Error ? error.message : String(error)}`, 'error');
  });
}

function scheduleConfigUpdate() {
  if (configUpdateTimer !== undefined) {
    window.clearTimeout(configUpdateTimer);
  }
  configUpdateTimer = window.setTimeout(() => {
    configUpdateTimer = undefined;
    syncConfigImmediately();
  }, 200);
}

function setField(key, value) {
  const device = getCurrentBlock().devices[selectedDeviceIndex];
  if (device) {
    device[key] = value;
  }
  renderDeviceList();
  scheduleConfigUpdate();
}

function fieldControl(device, field) {
  const [key, label, type] = field;
  const value = device[key];

  if (type === 'deviceType') {
    return `
      <label class="device-type-field">
        <span>${escapeHtml(label)}</span>
        <select data-field="${escapeHtml(key)}">
          ${DEVICE_TYPES.map(([valueKey, title]) =>
    `<option value="${escapeHtml(valueKey)}" ${value === valueKey ? 'selected' : ''}>${escapeHtml(title)}</option>`).join('')}
        </select>
      </label>`;
  }

  if (type === 'boolean') {
    return `
      <label class="checkbox-field">
        <input type="checkbox" data-field="${escapeHtml(key)}" ${value ? 'checked' : ''}>
        <span>${escapeHtml(label)}</span>
      </label>`;
  }

  if (type === 'textarea') {
    return `
      <label>
        <span>${escapeHtml(label)}</span>
        <textarea data-field="${escapeHtml(key)}">${escapeHtml(value)}</textarea>
      </label>`;
  }

  if (type === 'password') {
    return `
      <label>
        <span>${escapeHtml(label)}</span>
        <span class="password-control">
          <input id="password-${escapeHtml(key)}" type="password" data-field="${escapeHtml(key)}" value="${escapeHtml(value)}" autocomplete="new-password">
          <button
            class="password-toggle"
            type="button"
            data-password-toggle
            aria-controls="password-${escapeHtml(key)}"
            aria-label="Show password"
            aria-pressed="false"
            title="Show password"
          >
            <svg aria-hidden="true" focusable="false" viewBox="0 0 24 24">
              <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z"></path>
              <circle cx="12" cy="12" r="3"></circle>
              <path class="password-toggle-slash" d="m3 3 18 18"></path>
            </svg>
          </button>
        </span>
      </label>`;
  }

  const inputType = type === 'number' ? 'number' : 'text';
  return `
    <label>
      <span>${escapeHtml(label)}</span>
      <input type="${inputType}" data-field="${escapeHtml(key)}" value="${escapeHtml(value)}" autocomplete="off">
    </label>`;
}

export function getDeviceLayoutNodes(schema) {
  const devicesLayout = schema?.layout?.find(item => item.key === 'devices');
  const nodes = devicesLayout?.items;
  if (!Array.isArray(nodes)) {
    throw new Error('Plugin configuration schema is missing the devices layout.');
  }

  const identity = nodes.find(item =>
    item.type === 'fieldset'
    && Array.isArray(item.items)
    && item.items.some(field => field === 'devices[].deviceType'));
  const findSettings = node => {
    if (!node || typeof node !== 'object' || !Array.isArray(node.items)) {
      return undefined;
    }
    if (node.title === 'Settings') {
      return node;
    }
    return node.items.map(findSettings).find(Boolean);
  };
  const settings = findSettings(identity);
  if (!identity || !Array.isArray(identity.items) || !settings || !Array.isArray(settings.items)) {
    throw new Error('Plugin configuration schema is missing device identity or settings sections.');
  }

  return { identity, settings };
}

function renderSchemaNode(node, device, properties, options = {}) {
  if (typeof node === 'string') {
    const fieldMatch = node.match(/^devices\[\]\.(.+)$/);
    const key = fieldMatch?.[1];
    return key && properties[key] ? fieldControl(device, getFieldDefinition(key, properties)) : '';
  }

  if (!node || typeof node !== 'object') {
    return '';
  }

  const fieldMatch = typeof node.key === 'string' && node.key.match(/^devices\[\]\.(.+)$/);
  const useRgbCondition = getUseRgbCondition(node.condition);
  const conditionMatches = matchesSchemaCondition(node.condition, device);
  if (!conditionMatches && !(fieldMatch && useRgbCondition !== undefined)) {
    return '';
  }

  if (fieldMatch && properties[fieldMatch[1]]) {
    const field = fieldControl(device, getFieldDefinition(fieldMatch[1], properties));
    return useRgbCondition === undefined
      ? field
      : `<div class="conditional-field" data-show-for-use-rgb="${useRgbCondition}" ${conditionMatches ? '' : 'hidden'}>${field}</div>`;
  }

  if (node.type === 'flex' && node.items?.includes('devices[].sharedPolling')) {
    const sharedPollingToggle = node.items.find(item => item === 'devices[].sharedPolling');
    const dependentFields = node.items.filter(item => item !== sharedPollingToggle);
    return `
      <div class="shared-polling-settings">
        ${renderSchemaNode(sharedPollingToggle, device, properties)}
        <div class="form-grid shared-polling-fields" ${device.sharedPolling ? '' : 'hidden'}>
          ${dependentFields.map(child => renderSchemaNode(child, device, properties)).join('')}
        </div>
      </div>`;
  }

  const fieldGroup = Array.isArray(node.items)
    ? CUSTOM_FIELD_GROUPS.find(group =>
      node.items.some(item => typeof item === 'string' && group.fields.has(item)))
    : undefined;
  const groupedFields = fieldGroup
    ? node.items.filter(item => typeof item === 'string' && fieldGroup.fields.has(item))
    : [];
  const renderItems = items => items
    .map(child => renderSchemaNode(child, device, properties))
    .join('');
  const renderGroupedFields = groupedFields
    .map(child => {
      const fieldKey = child.replace('devices[].', '');
      return `<div class="${fieldGroup.fieldClass} ${fieldGroup.fieldClass}-${fieldKey}">${renderSchemaNode(child, device, properties)}</div>`;
    })
    .join('');
  const children = Array.isArray(node.items)
    ? fieldGroup
      ? node.items.map(child => {
        if (typeof child === 'string' && fieldGroup.fields.has(child)) {
          return child === groupedFields[0]
            ? `<div class="form-grid ${fieldGroup.containerClass}">${renderGroupedFields}</div>`
            : '';
        }
        return renderSchemaNode(child, device, properties);
      }).join('')
      : renderItems(node.items)
    : '';
  if (!children) {
    return '';
  }

  const title = typeof node.title === 'string'
    ? node.title.replace('{{ value.deviceType }}', device.deviceType || 'Device')
    : '';
  if (title.includes('---')) {
    return '';
  }

  if (node.expandable) {
    const open = options.open ?? node.expanded === true;
    const batterySettings = title === 'Battery Settings';
    const content = batterySettings ? `<div class="form-grid battery-fields">${children}</div>` : children;
    return `
      <details class="form-section${batterySettings ? ' battery-settings' : ''}" ${open ? 'open' : ''}>
        <summary>${escapeHtml(title || 'Settings')}</summary>
        ${content}
      </details>`;
  }

  if (node.type === 'flex') {
    return `<div class="form-grid">${children}</div>`;
  }

  if (title) {
    return `
      <section class="schema-section">
        <h3>${escapeHtml(title)}</h3>
        ${children}
      </section>`;
  }

  return node.type === 'section' ? `<div class="form-grid">${children}</div>` : children;
}

function renderDeviceEditor() {
  const editor = document.getElementById('device-editor');
  const block = getCurrentBlock();

  if (!block || selectedDeviceIndex < 0 || !block.devices[selectedDeviceIndex]) {
    editor.innerHTML = `
      <div class="empty-state">
        <h2>No device selected</h2>
        <p>Add a device or select one from the list.</p>
      </div>`;
    return;
  }

  const device = block.devices[selectedDeviceIndex];
  const properties = pluginSchema.schema.properties.devices.items.properties;
  const { identity, settings } = getDeviceLayoutNodes(pluginSchema);
  const identityItems = identity.items.filter(item => item !== settings);
  editor.innerHTML = `
    <form class="device-config-form" autocomplete="off">
    <div class="editor-heading">
      <div>
        <p class="eyebrow">Device ${selectedDeviceIndex + 1}</p>
        <h2>${escapeHtml(device.deviceName || 'Unnamed device')}</h2>
      </div>
      ${deleteConfirmationOpen ? `
        <div class="delete-confirmation" role="group" aria-label="Confirm device deletion">
          <span role="status" aria-live="polite">Delete "${escapeHtml(device.deviceName || 'this device')}"?</span>
          <button id="confirm-delete-device" class="button button-danger" type="button">Delete device</button>
          <button id="cancel-delete-device" class="button" type="button">Cancel</button>
        </div>` : '<button id="delete-device" class="button button-danger" type="button">Delete</button>'}
    </div>
    <details class="form-section" open>
      <summary>Identity</summary>
      <div class="form-grid">
        ${identityItems.map(item => renderSchemaNode(item, device, properties)).join('')}
      </div>
    </details>
    ${settings.items.map(node => renderSchemaNode(node, device, properties)).join('')}
    </form>
  `;

  editor.querySelector('.device-config-form').addEventListener('submit', event => {
    event.preventDefault();
  });

  editor.querySelectorAll('[data-field]').forEach(control => {
    const key = control.dataset.field;
    const update = event => {
      if (control.type === 'checkbox') {
        setField(key, control.checked);
      } else if (control.type === 'number') {
        setField(key, control.value === '' ? undefined : Number(control.value));
      } else {
        setField(key, control.value);
      }

      if (event.type === 'change') {
        syncConfigImmediately();
      }

      if (key === 'deviceType') {
        renderDeviceEditor();
        return;
      }

      if (key === 'useRGB') {
        editor.querySelectorAll('[data-show-for-use-rgb]').forEach(field => {
          field.hidden = field.dataset.showForUseRgb !== String(control.checked);
        });
        return;
      }

      if (key === 'sharedPolling') {
        editor.querySelector('.shared-polling-fields').hidden = !control.checked;
        return;
      }

      if (key === 'deviceName') {
        const heading = editor.querySelector('.editor-heading h2');
        if (heading) {
          heading.textContent = control.value || 'Unnamed device';
        }
      }
    };
    control.addEventListener('input', update);
    control.addEventListener('change', update);
  });

  editor.querySelectorAll('[data-password-toggle]').forEach(button => {
    button.addEventListener('click', () => {
      const input = button.parentElement.querySelector('input');
      const showPassword = input.type === 'password';
      input.type = showPassword ? 'text' : 'password';
      button.setAttribute('aria-label', showPassword ? 'Hide password' : 'Show password');
      button.setAttribute('aria-pressed', String(showPassword));
      button.title = showPassword ? 'Hide password' : 'Show password';
    });
  });

  if (deleteConfirmationOpen) {
    document.getElementById('confirm-delete-device').addEventListener('click', () => {
      deleteConfirmationOpen = false;
      block.devices.splice(selectedDeviceIndex, 1);
      selectedDeviceIndex = Math.min(selectedDeviceIndex, block.devices.length - 1);
      syncConfigImmediately();
      renderDeviceList();
      renderDeviceEditor();
    });
    document.getElementById('cancel-delete-device').addEventListener('click', () => {
      deleteConfirmationOpen = false;
      renderDeviceEditor();
      document.getElementById('delete-device').focus();
    });
  } else {
    document.getElementById('delete-device').addEventListener('click', () => {
      deleteConfirmationOpen = true;
      renderDeviceEditor();
      document.getElementById('confirm-delete-device').focus();
    });
  }
}

function renderDeviceList() {
  const list = document.getElementById('device-list');
  const devices = getCurrentBlock()?.devices ?? [];
  list.innerHTML = devices.length ? devices.map((device, index) => `
    <button class="device-card ${index === selectedDeviceIndex ? 'selected' : ''}" type="button" data-device-index="${index}">
      <strong>${escapeHtml(device.deviceName || 'Unnamed device')}</strong>
      <small>${escapeHtml(device.deviceType || 'Unknown type')}</small>
    </button>`).join('') : '<p>No devices configured.</p>';

  list.querySelectorAll('[data-device-index]').forEach(button => {
    button.addEventListener('click', () => {
      selectedDeviceIndex = Number(button.dataset.deviceIndex);
      deleteConfirmationOpen = false;
      renderDeviceList();
      renderDeviceEditor();
    });
  });
}

async function saveConfiguration() {
  const block = getCurrentBlock();
  block.name = document.getElementById('platform-name').value;
  block.description = document.getElementById('platform-description').value;

  const errors = validateDevices(block.devices);
  if (errors.length) {
    status(errors.join(' '), 'error');
    return;
  }

  if (!window.homebridge) {
    status('Homebridge UI API is unavailable.', 'error');
    return;
  }

  try {
    status('Saving...');
    await updateConfigInHomebridge();
    if (typeof window.homebridge.savePluginConfig === 'function') {
      await window.homebridge.savePluginConfig();
    }
    status('Configuration saved.', 'success');
  } catch (error) {
    status(`Could not save configuration: ${error instanceof Error ? error.message : String(error)}`, 'error');
  }
}

async function initialize() {
  if (!window.homebridge?.getPluginConfig) {
    status('Homebridge UI API is unavailable.', 'error');
    return;
  }

  try {
    const loaded = await window.homebridge.getPluginConfig();
    if (typeof window.homebridge.getPluginConfigSchema !== 'function') {
      throw new Error('Homebridge UI does not provide the plugin configuration schema API.');
    }
    pluginSchema = await window.homebridge.getPluginConfigSchema();
    configBlocks = normalizeConfigBlocks(loaded);
    const block = getCurrentBlock();
    document.getElementById('platform-name').value = block.name || '';
    document.getElementById('platform-description').value = block.description || '';
    selectedDeviceIndex = block.devices.length ? 0 : -1;
    renderDeviceList();
    renderDeviceEditor();
  } catch (error) {
    status(`Could not load configuration: ${error instanceof Error ? error.message : String(error)}`, 'error');
  }
}

if (typeof document !== 'undefined') {
  document.getElementById('platform-name').addEventListener('input', event => {
    getCurrentBlock().name = event.target.value;
    scheduleConfigUpdate();
  });
  document.getElementById('platform-name').addEventListener('change', syncConfigImmediately);
  document.getElementById('platform-description').addEventListener('input', event => {
    getCurrentBlock().description = event.target.value;
    scheduleConfigUpdate();
  });
  document.getElementById('platform-description').addEventListener('change', syncConfigImmediately);
  document.getElementById('add-device').addEventListener('click', () => {
    getCurrentBlock().devices.push(createDevice());
    selectedDeviceIndex = getCurrentBlock().devices.length - 1;
    deleteConfirmationOpen = false;
    syncConfigImmediately();
    renderDeviceList();
    renderDeviceEditor();
    const deviceList = document.getElementById('device-list');
    const newDeviceButton = deviceList.querySelector(`[data-device-index="${selectedDeviceIndex}"]`);
    if (newDeviceButton) {
      newDeviceButton.focus();
      window.requestAnimationFrame(() => {
        deviceList.scrollLeft = deviceList.scrollWidth;
      });
    }
  });
  document.getElementById('save-button').addEventListener('click', () => {
    void saveConfiguration();
  });
  void initialize();
}
