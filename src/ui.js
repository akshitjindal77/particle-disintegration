const $ = id => document.getElementById(id);

export const settings = {
  count: 150000,
  size: .014,
  radius: .43,
  repulsion: 56,
  directional: 1.25,
  turbulence: 8,
  spring: 22,
  damping: 5.4,
  bloom: .22,
  lighting: 1,
  quality: 'auto',
  rotationSpeed: .33,
  baseColor: '#edf0f3',
  disturbedColor: '#b9e6ed',
  rotation: !matchMedia('(prefers-reduced-motion: reduce)').matches,
  ambient: true,
  mode: 'body',
};

const ranges = {
  particle: [
    ['count', 'Particle count', 25000, 300000, 5000, x => x.toLocaleString('en-US')],
    ['size', 'Particle size', .006, .027, .0005, x => Math.round(x * 1000) + ' mm'],
  ],
  physics: [
    ['radius', 'Interaction radius', .12, 1.10, .01, x => x.toFixed(2) + ' m'],
    ['repulsion', 'Repulsion strength', 5, 105, 1, x => x + ' m/s\u00b2'],
    ['directional', 'Directional force', 0, 2.5, .05, x => x.toFixed(2) + '\u00d7'],
    ['turbulence', 'Turbulence', 0, 30, .5, x => x.toFixed(1)],
    ['spring', 'Reconstruction speed', 6, 48, 1, x => x + ' s\u207b\u00b2'],
    ['damping', 'Velocity damping', 1.5, 12, .1, x => x.toFixed(1) + ' s\u207b\u00b9'],
  ],
  render: [
    ['bloom', 'Bloom intensity', 0, 1.2, .01, x => x.toFixed(2)],
    ['lighting', 'Lighting intensity', .35, 2.5, .05, x => x.toFixed(2) + '\u00d7'],
  ],
  camera: [
    ['rotationSpeed', 'Rotation speed', .05, 2, .01, x => x.toFixed(2)],
  ],
};

export function createUI(actions) {
  const notice = $('notice');
  const loading = $('loading');
  let showTimer;
  const notify = text => {
    notice.textContent = text;
    notice.showPopover();
    clearTimeout(showTimer);
    showTimer = setTimeout(() => { notice.hidePopover(); }, 5000);
  };

  function range(group, [key, name, min, max, step, format]) {
    const label = document.createElement('label');
    label.className = 'range-setting';
    const caption = document.createElement('span');
    caption.textContent = name;
    const input = document.createElement('input');
    input.type = 'range';
    input.id = 'setting-' + key;
    input.min = min;
    input.max = max;
    input.step = step;
    input.value = settings[key];
    const output = document.createElement('output');
    output.htmlFor = input.id;
    const display = () => {
      const value = input.valueAsNumber;
      output.value = format(value);
      input.style.setProperty('--fill', ((value - min) / (max - min) * 100) + '%');
    };
    input.addEventListener('input', () => {
      display();
      if (key !== 'count') settings[key] = input.valueAsNumber;
    });
    if (key === 'count') input.addEventListener('change', () => {
      settings.count = input.valueAsNumber;
      actions.count(settings.count);
    });
    display();
    label.append(caption, output, input);
    group.appendChild(label);
  }
  for (const [group, controls] of Object.entries(ranges)) {
    controls.forEach(control => range($(group + '-controls'), control));
  }
  for (const [key, name] of [['baseColor', 'Base color'], ['disturbedColor', 'Disturbed color']]) {
    const label = document.createElement('label');
    label.className = 'setting-row';
    label.textContent = name;
    const input = document.createElement('input');
    input.type = 'color';
    input.id = 'setting-' + key;
    input.value = settings[key];
    input.addEventListener('input', () => { settings[key] = input.value; });
    label.appendChild(input);
    $('color-controls').appendChild(label);
  }
  for (const key of ['rotation', 'ambient']) {
    const input = $(key);
    input.checked = settings[key];
    input.addEventListener('change', () => { settings[key] = input.checked; });
  }

  const mode = value => {
    settings.mode = value;
    $('body-mode').setAttribute('aria-pressed', String(value === 'body'));
    $('head-mode').setAttribute('aria-pressed', String(value === 'head'));
  };
  for (const value of ['body', 'head']) $(value + '-mode').addEventListener('click', () => {
    mode(value);
    actions.frame(value);
  });

  const quality = $('quality');
  quality.value = settings.quality;
  quality.addEventListener('change', () => {
    settings.quality = quality.value;
    actions.quality();
  });

  const toggle = $('panel-toggle');
  const panel = $('settings');
  const close = () => {
    panel.close();
    actions.panel(false);
    toggle.setAttribute('aria-expanded', 'false');
    toggle.focus({ preventScroll: true });
  };
  toggle.addEventListener('click', () => {
    actions.panel(true);
    toggle.setAttribute('aria-expanded', 'true');
    panel.showModal();
  });
  $('panel-close').addEventListener('click', close);
  panel.addEventListener('cancel', event => {
    event.preventDefault();
    close();
  });
  panel.addEventListener('click', event => {
    if (event.target === panel) close();
  });

  $('burst').addEventListener('click', () => { close(); actions.burst(); });
  $('reset').addEventListener('click', () => { mode('body'); actions.reset(); });
  $('camera-reset').addEventListener('click', () => actions.frame(settings.mode));
  const fullscreen = $('fullscreen');
  fullscreen.disabled = !document.fullscreenEnabled;
  fullscreen.addEventListener('click', async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch { notify('Fullscreen is unavailable in this browser window.'); }
  });
  document.addEventListener('fullscreenchange', () => {
    const label = document.fullscreenElement ? 'Exit fullscreen' : 'Enter fullscreen';
    fullscreen.setAttribute('aria-label', label);
  });

  const fileInput = $('model-file');
  const open = file => {
    if (!file) return;
    if (!/\.glb$/i.test(file.name)) {
      notify('Choose a binary glTF model (.glb).');
      return;
    }
    actions.model(file);
    if (panel.open && matchMedia('(max-width: 600px)').matches) close();
  };
  $('upload').addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => {
    open(fileInput.files[0]);
    fileInput.value = '';
  });

  const overlay = $('drop-overlay');
  let dragDepth = 0;
  const isFile = event => event.dataTransfer?.types.includes('Files');
  window.addEventListener('dragenter', event => {
    if (!isFile(event)) return;
    event.preventDefault();
    if (++dragDepth === 1) overlay.hidden = false;
  });
  window.addEventListener('dragover', event => {
    if (!isFile(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
  });
  window.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) overlay.hidden = true;
  });
  window.addEventListener('drop', event => {
    if (!event.dataTransfer?.files.length) return;
    event.preventDefault();
    dragDepth = 0;
    overlay.hidden = true;
    open(event.dataTransfer.files[0]);
  });

  return {
    notify,
    mode,
    suggestedCount(value) {
      const input = $('setting-count');
      input.value = value;
      input.dispatchEvent(new Event('input'));
    },
    modelName(name) {
      $('stage-name').textContent = name;
    },
    count(n) { $('particle-value').textContent = n.toLocaleString('en-US'); },
    fps(n) { $('fps-value').textContent = n + ' FPS'; },
    status(text) {
      const node = $('status-value');
      if (node.textContent !== text) node.textContent = text;
    },
    engine(gpu, bloom, device) {
      const mode = gpu ? 'WebGL 2 / GPU' : 'WebGL 2 / CPU fallback';
      $('engine-value').textContent = device ? mode + ' \u00b7 ' + device : mode;
      if (!gpu) {
        const count = $('setting-count');
        count.value = 25000;
        count.disabled = true;
        count.title = 'CPU mode uses 25,000 particles.';
        count.dispatchEvent(new Event('input'));
      }
      $('setting-bloom').disabled = !bloom;
      if (!bloom) $('setting-bloom').title = 'Requires floating-point render targets.';
    },
    loading(text, progress) {
      $('loading-text').textContent = text;
      $('loading-progress').style.width = progress + '%';
    },
    ready() {
      loading.classList.add('is-complete');
      setTimeout(() => { loading.hidden = true; }, 500);
    },
    failed(text) {
      $('loading-text').textContent = text;
      $('loading-progress').parentElement.hidden = true;
    },
  };
}
