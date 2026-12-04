precision highp float;
precision highp int;
uniform sampler2D homeState;
uniform sampler2D positionState;
uniform sampler2D velocityState;
uniform vec4 origins[BRUSH_SEGMENTS];
uniform vec4 tips[BRUSH_SEGMENTS];
uniform vec4 flows[BRUSH_SEGMENTS];
uniform vec4 normals[BRUSH_SEGMENTS];
uniform int segmentCount;
uniform float frameDuration;
uniform float dt;
uniform float clock;
uniform float radius;
uniform float repulsion;
uniform float directional;
uniform float turbulence;
uniform float spring;
uniform float damping;
uniform float burst;
uniform float burstAge;
uniform float centerY;
uniform float initialize;
layout(location = 0) out vec4 outPosition;
layout(location = 1) out vec4 outVelocity;

vec3 safeUnit(vec3 a) {
  return a * inversesqrt(max(dot(a, a), .00001));
}

// Transverse waves have zero divergence since their axes are
// perpendicular to the wave vectors. They bend the wake without inflating it.
vec3 curlField(vec3 p, float time, float seed) {
  vec3 broad = vec3(.52, -.78, 0.0) * sin(dot(p, vec3(3.0, 2.0, 1.0)) + time * 1.3);
  vec3 crosswind = vec3(0.0, .56, -.42) * sin(dot(p, vec3(-1.0, 3.0, 4.0)) - time * 1.7);
  vec3 eddy = vec3(.29, 0.0, .58) * sin(dot(p, vec3(8.0, -3.0, -4.0)) + time * 2.1 + seed * 6.28);
  return broad + crosswind + eddy * .62;
}

void main() {
  ivec2 uv = ivec2(gl_FragCoord.xy);
  vec4 origin = texelFetch(homeState, uv, 0);
  if (initialize > .5 || origin.w < 0.0) {
    outPosition = vec4(origin.xyz, 0.0);
    outVelocity = vec4(0.0);
    return;
  }

  vec4 state = texelFetch(positionState, uv, 0);
  vec3 home = origin.xyz;
  vec3 position = state.xyz;
  vec3 velocity = texelFetch(velocityState, uv, 0).xyz;
  vec3 offset = position - home;
  float displacement = dot(offset, offset);
  float seed = origin.w;
  float grain = fract(seed * 97.37 + .17);
  float energy = state.w * exp(-dt * mix(2.8, 4.3, grain));
  float loose = 1.0 - smoothstep(.07, .69, burstAge);
  float mobility = mix(.39, 1.62, pow(seed, 1.3));
  vec3 accel = -offset * spring * mix(.83, 1.15, grain) * mix(1.0, .27, loose) * (1.0 - energy * .31);
  float contact = 0.0;
  vec3 brushForce = vec3(0.0);

  // Capture settled particles along the swept surface while letting released
  // grains coast away. Home bounds keep a wake from recruiting distant armor.
  float attachment = 1.0 - smoothstep(.015, radius * radius + .05, displacement);
  if (attachment > 0.0) {
    for (int i = 0; i < BRUSH_SEGMENTS; i++) {
      if (i >= segmentCount) break;
      vec3 stroke = tips[i].xyz - origins[i].xyz;
      vec3 toHome = home - origins[i].xyz;
      float along = clamp(dot(toHome, stroke) / max(dot(stroke, stroke), .00001), 0.0, 1.0);
      vec3 across = toHome - stroke * along;
      vec3 surface = normals[i].xyz;
      float depth = dot(across, surface);
      float metric = dot(across, across) + depth * depth * 1.75;
      float width = radius * mix(.69, 1.08, grain);
      if (metric >= width * width) continue;

      float proximity = 1.0 - smoothstep(.02, 1.0, metric / (width * width));
      float speed = flows[i].w;
      float motion = speed / (speed + 2.6);
      float pace = smoothstep(.5, 12.5, speed);
      vec3 heading = flows[i].xyz / max(speed, .001);
      float stamp = clamp(origins[i].w / frameDuration, .25, 1.2);
      float coupling = proximity * stamp * motion * mix(.30, 1.0, pace) * attachment;
      vec3 lift = surface * mix(.13, .29, grain) + safeUnit(across) * .075;
      vec3 drive = heading * (repulsion * directional * mobility * (.40 + pace * 1.88 + speed * .11));
      vec3 transfer = (flows[i].xyz - heading * max(0.0, dot(velocity, heading))) * directional * 2.2;
      brushForce += (drive + lift * repulsion * (.35 + motion) + transfer) * coupling;
      contact += coupling;
    }
  }
  if (contact <= 0.0 && burst < .5 && state.w == 0.0 && displacement == 0.0) {
    outPosition = state;
    outVelocity = vec4(0.0);
    return;
  }

  vec3 curl = curlField(position, clock, grain);
  if (burst > .5) {
    vec3 outward = safeUnit(home - vec3(0.0, centerY, 0.0));
    velocity += (outward + curl * .69) * mix(3.4, 9.0, seed);
    energy = max(energy, .60 + .4 * seed);
  }
  accel += brushForce / max(1.0, contact * 1.18);
  accel += curl * turbulence * (min(contact, .65) * 1.3 + energy * mix(.32, .89, seed));
  float drag = damping * mix(.80, 1.20, seed) * mix(1.0, .40, loose) * (1.0 - energy * .23);
  velocity = (velocity + accel * dt) * exp(-drag * dt);
  float speed = length(velocity);
  velocity *= min(1.0, 17.0 / max(.0001, speed));
  position += velocity * dt;
  energy = max(energy, min(.98, contact * .60 + smoothstep(.05, 3.0, speed) * .58));
  offset = position - home;
  if (energy < .015 && dot(offset, offset) < .0000015 && speed < .011) {
    position = home;
    velocity = vec3(0.0);
    energy = 0.0;
  }
  outPosition = vec4(position, energy);
  outVelocity = vec4(velocity, 0.0);
}
