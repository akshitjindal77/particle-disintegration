in vec3 vColor;
in float vEnergy;
out vec4 fragmentColor;
void main() {
  vec2 p = 2.0 * gl_PointCoord - 1.0;
  float distanceSquared = dot(p, p);
  if (distanceSquared > 1.0) discard;
  float edge = 1.0 - smoothstep(.29, 1.0, distanceSquared);
  float center = mix(1.04, .60, distanceSquared);
  fragmentColor = vec4(vColor * center, edge * mix(.94, .84, vEnergy));
}
