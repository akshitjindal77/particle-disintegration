in vec3 particleNormal;
in vec4 particleColor;
in vec4 traits;
#ifndef GPU_STATE
  in float aEnergy;
#else
  in vec2 particleUV;
  uniform sampler2D positionState;
  uniform bool useState;
#endif
uniform float pointScale;
uniform float renderDensity;
uniform float lighting;
uniform vec3 baseColor;
uniform vec3 disturbedColor;
out vec3 vColor;
out float vEnergy;

void main() {
  vec3 particle = position;
  float energy = 0.0;
  #ifndef GPU_STATE
    energy = aEnergy;
  #else
    if (useState) {
      vec4 state = texture(positionState, particleUV);
      particle = state.xyz;
      energy = state.a;
    }
  #endif
  vec4 viewPosition = modelViewMatrix * vec4(particle, 1.0);
  vec3 eye = normalize(cameraPosition - particle);
  vec3 n = normalize(particleNormal);
  vec3 key = normalize(vec3(-.55, .83, .40));
  vec3 fill = normalize(vec3(.39, .46, .73));
  vec3 rim = normalize(vec3(.59, .51, -.64));
  float view = max(0.0, dot(n, eye));
  float overhead = max(0.0, dot(n, key));
  float edgeLight = max(0.0, dot(n, rim));
  float softFill = max(0.0, dot(n, fill));
  float grazing = 1.0 - view;
  float fresnel = grazing * grazing * grazing;
  float roughness = clamp(traits.z, .14, 1.0);
  float metal = clamp(traits.w, 0.0, 1.0);
  float ao = mix(.24, 1.0, clamp(particleColor.a, 0.0, 1.0));
  vec3 albedo = particleColor.rgb * baseColor;
  float sheen = pow(max(0.0, dot(n, normalize(key + eye))), mix(110.0, 7.0, roughness));
  float shoulder = pow(max(0.0, dot(n, normalize(rim + eye))), mix(74.0, 8.0, roughness));
  vec3 diffuse = vec3(.14,.145,.16) * ao + vec3(.87,.84,.80) * overhead
    + vec3(.24,.26,.29) * softFill + vec3(.24,.27,.30) * edgeLight;
  vec3 f0 = mix(vec3(.038), albedo * 1.12, metal);
  vec3 lit = albedo * diffuse * ao * (1.0 - metal*.29);
  lit += f0 * (sheen * (1.3 - roughness*.37) + shoulder*.55);
  lit += vec3(.24,.30,.36) * fresnel * edgeLight * (.17 + metal*.22) * ao;
  lit *= lighting * mix(.77, 1.18, traits.x);
  lit += traits.y * particleColor.rgb;
  float traveled = length(particle - position);
  vEnergy = max(energy, smoothstep(.035, .82, traveled) * .5);
  vec3 moving = disturbedColor * (.29 + traits.x * .87);
  vColor = mix(lit, moving, vEnergy * .82) + moving * vEnergy * vEnergy * (.10 + pow(traits.x, 9.0) * .76);
  gl_Position = projectionMatrix * viewPosition;
  float scale = pointScale / max(.16, -viewPosition.z);
  float grain = mix(.73, 1.25, traits.x);
  gl_PointSize = clamp(scale * grain * renderDensity * (1.0 - .20*vEnergy), 1.08, 6.8);
}
