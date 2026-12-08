// 조명 · 텍스쳐 비교 뷰어
// 수업 내용: 모델링(정점/법선), 변환, 관측/투영, Phong 조명, Gouraud vs Phong shading, 텍스쳐 매핑

var gl, canvas;
var programs = {};          // { gouraud: {...}, phong: {...} }
var numVertices = 0;

// 상태값
var theta = [0, 0, 0];      // x, y, z축 회전각(도)
var axis = 1;               // 현재 회전축 (0:x, 1:y, 2:z)
var texture, useTexture = true;

// ---------------------------------------------------------------
// 1. 간단한 행렬 함수 (열 우선 4x4, Float32Array)
// ---------------------------------------------------------------
function identity() {
  return new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]);
}

function mult(a, b) {            // a * b
  var r = new Float32Array(16);
  for (var col = 0; col < 4; col++)
    for (var row = 0; row < 4; row++) {
      var s = 0;
      for (var k = 0; k < 4; k++) s += a[k*4 + row] * b[col*4 + k];
      r[col*4 + row] = s;
    }
  return r;
}

function translate(x, y, z) {
  var m = identity();
  m[12] = x; m[13] = y; m[14] = z;
  return m;
}

function rotateX(deg) {
  var a = deg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  return new Float32Array([1,0,0,0, 0,c,s,0, 0,-s,c,0, 0,0,0,1]);
}
function rotateY(deg) {
  var a = deg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  return new Float32Array([c,0,-s,0, 0,1,0,0, s,0,c,0, 0,0,0,1]);
}
function rotateZ(deg) {
  var a = deg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  return new Float32Array([c,s,0,0, -s,c,0,0, 0,0,1,0, 0,0,0,1]);
}

// 원근 투영 행렬 (수업의 perspective(fovy, aspect, near, far))
function perspective(fovy, aspect, near, far) {
  var f = 1.0 / Math.tan(fovy * Math.PI / 360);
  var d = far - near;
  return new Float32Array([
    f/aspect, 0, 0, 0,
    0, f, 0, 0,
    0, 0, -(far+near)/d, -1,
    0, 0, -2*far*near/d, 0
  ]);
}

// ---------------------------------------------------------------
// 2. Shader 소스
// ---------------------------------------------------------------

// ---- Gouraud: 조명 계산을 정점 shader에서 하고 결과를 보간 ----
var gouraudVS = [
  "attribute vec4 vPosition;",
  "attribute vec3 vNormal;",
  "attribute vec2 vTexCoord;",
  "uniform mat4 modelViewMatrix;",
  "uniform mat4 projectionMatrix;",
  "uniform vec3 lightPos;",
  "uniform float shininess;",
  "varying float fDiffuse;",
  "varying float fSpecular;",
  "varying vec2 fTexCoord;",
  "void main() {",
  "  vec3 pos = (modelViewMatrix * vPosition).xyz;",
  "  vec3 N = normalize((modelViewMatrix * vec4(vNormal, 0.0)).xyz);",
  "  vec3 L = normalize(lightPos - pos);",
  "  vec3 E = normalize(-pos);",
  "  vec3 H = normalize(L + E);",
  "  float Kd = max(dot(L, N), 0.0);",
  "  fDiffuse = 0.2 + 0.8 * Kd;",                       // ambient + diffuse
  "  fSpecular = 0.0;",
  "  if (dot(L, N) > 0.0) fSpecular = pow(max(dot(N, H), 0.0), shininess);",
  "  fTexCoord = vTexCoord;",
  "  gl_Position = projectionMatrix * modelViewMatrix * vPosition;",
  "}"
].join("\n");

var gouraudFS = [
  "precision mediump float;",
  "uniform sampler2D tex;",
  "uniform bool useTexture;",
  "uniform vec3 baseColor;",
  "varying float fDiffuse;",
  "varying float fSpecular;",
  "varying vec2 fTexCoord;",
  "void main() {",
  "  vec3 base = baseColor;",
  "  if (useTexture) base = texture2D(tex, fTexCoord).rgb;",
  "  gl_FragColor = vec4(base * fDiffuse + vec3(0.8 * fSpecular), 1.0);",
  "}"
].join("\n");

// ---- Phong: 법선/위치를 보간해서 단편 shader에서 조명 계산 ----
var phongVS = [
  "attribute vec4 vPosition;",
  "attribute vec3 vNormal;",
  "attribute vec2 vTexCoord;",
  "uniform mat4 modelViewMatrix;",
  "uniform mat4 projectionMatrix;",
  "varying vec3 fPos;",
  "varying vec3 fNormal;",
  "varying vec2 fTexCoord;",
  "void main() {",
  "  fPos = (modelViewMatrix * vPosition).xyz;",
  "  fNormal = (modelViewMatrix * vec4(vNormal, 0.0)).xyz;",
  "  fTexCoord = vTexCoord;",
  "  gl_Position = projectionMatrix * modelViewMatrix * vPosition;",
  "}"
].join("\n");

var phongFS = [
  "precision mediump float;",
  "uniform sampler2D tex;",
  "uniform bool useTexture;",
  "uniform vec3 baseColor;",
  "uniform vec3 lightPos;",
  "uniform float shininess;",
  "varying vec3 fPos;",
  "varying vec3 fNormal;",
  "varying vec2 fTexCoord;",
  "void main() {",
  "  vec3 N = normalize(fNormal);",
  "  vec3 L = normalize(lightPos - fPos);",
  "  vec3 E = normalize(-fPos);",
  "  vec3 H = normalize(L + E);",
  "  float Kd = max(dot(L, N), 0.0);",
  "  float Ks = 0.0;",
  "  if (dot(L, N) > 0.0) Ks = pow(max(dot(N, H), 0.0), shininess);",
  "  vec3 base = baseColor;",
  "  if (useTexture) base = texture2D(tex, fTexCoord).rgb;",
  "  gl_FragColor = vec4(base * (0.2 + 0.8 * Kd) + vec3(0.8 * Ks), 1.0);",
  "}"
].join("\n");

function compile(type, src) {
  var s = gl.createShader(type);
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS))
    alert("Shader 오류:\n" + gl.getShaderInfoLog(s));
  return s;
}

function makeProgram(vsSrc, fsSrc) {
  var p = gl.createProgram();
  gl.attachShader(p, compile(gl.VERTEX_SHADER, vsSrc));
  gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fsSrc));
  // 두 프로그램이 같은 버퍼 설정을 쓰도록 attribute 위치를 고정
  gl.bindAttribLocation(p, 0, "vPosition");
  gl.bindAttribLocation(p, 1, "vNormal");
  gl.bindAttribLocation(p, 2, "vTexCoord");
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS))
    alert("Link 오류:\n" + gl.getProgramInfoLog(p));

  var names = ["modelViewMatrix", "projectionMatrix", "lightPos",
               "shininess", "tex", "useTexture", "baseColor"];
  var info = { program: p };
  names.forEach(function (n) { info[n] = gl.getUniformLocation(p, n); });
  return info;
}

// ---------------------------------------------------------------
// 3. 모델링: 구, 정육면체 (위치 / 법선 / 텍스쳐 좌표)
// ---------------------------------------------------------------
function buildSphere(seg) {
  var pos = [], nor = [], tex = [];

  function vertex(i, j) {
    var t = i * Math.PI / seg;          // 위도 방향 0 ~ PI
    var p = j * 2 * Math.PI / seg;      // 경도 방향 0 ~ 2PI
    var x = Math.sin(t) * Math.cos(p);
    var y = Math.cos(t);
    var z = Math.sin(t) * Math.sin(p);
    pos.push(x, y, z);
    nor.push(x, y, z);                  // 단위 구에서는 법선 n = p
    tex.push(j / seg, 1 - i / seg);
  }

  for (var i = 0; i < seg; i++) {
    for (var j = 0; j < seg; j++) {
      vertex(i, j);   vertex(i + 1, j);   vertex(i + 1, j + 1);
      vertex(i, j);   vertex(i + 1, j + 1); vertex(i, j + 1);
    }
  }
  return { pos: pos, nor: nor, tex: tex };
}

function buildCube() {
  var pos = [], nor = [], tex = [];
  var h = 0.8;                          // 한 변 절반 길이
  // [법선, u축, v축]
  var faces = [
    [[0,0,1],  [1,0,0], [0,1,0]],
    [[0,0,-1], [1,0,0], [0,1,0]],
    [[1,0,0],  [0,0,1], [0,1,0]],
    [[-1,0,0], [0,0,1], [0,1,0]],
    [[0,1,0],  [1,0,0], [0,0,1]],
    [[0,-1,0], [1,0,0], [0,0,1]]
  ];
  var uv = [[0,0], [1,0], [1,1], [0,1]];
  var sign = [[-1,-1], [1,-1], [1,1], [-1,1]];

  faces.forEach(function (f) {
    var n = f[0], u = f[1], v = f[2];
    var corners = sign.map(function (s) {
      return [0,1,2].map(function (k) {
        return h * (n[k] + s[0] * u[k] + s[1] * v[k]);
      });
    });
    [0, 1, 2, 0, 2, 3].forEach(function (idx) {
      pos.push(corners[idx][0], corners[idx][1], corners[idx][2]);
      nor.push(n[0], n[1], n[2]);
      tex.push(uv[idx][0], uv[idx][1]);
    });
  });
  return { pos: pos, nor: nor, tex: tex };
}

// 버퍼를 만들어 GPU로 전송 (모델이 바뀔 때마다 호출)
var buffers = {};

function loadModel() {
  var shape = document.getElementById("shape").value;
  var seg = parseInt(document.getElementById("seg").value);
  var m = (shape === "sphere") ? buildSphere(seg) : buildCube();
  numVertices = m.pos.length / 3;

  function upload(name, data) {
    if (!buffers[name]) buffers[name] = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffers[name]);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW);
  }
  upload("pos", m.pos);
  upload("nor", m.nor);
  upload("tex", m.tex);
}

function bindAttributes() {
  gl.bindBuffer(gl.ARRAY_BUFFER, buffers.pos);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
  gl.bindBuffer(gl.ARRAY_BUFFER, buffers.nor);
  gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 0, 0);
  gl.bindBuffer(gl.ARRAY_BUFFER, buffers.tex);
  gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 0, 0);
  gl.enableVertexAttribArray(0);
  gl.enableVertexAttribArray(1);
  gl.enableVertexAttribArray(2);
}

// ---------------------------------------------------------------
// 4. 텍스쳐: 16x16 체크무늬를 코드로 생성
// ---------------------------------------------------------------
function createTexture() {
  var size = 16, checks = 4;            // 한 칸 = 4 텍셀
  var data = new Uint8Array(4 * size * size);
  for (var i = 0; i < size; i++) {
    for (var j = 0; j < size; j++) {
      var cx = Math.floor(i / (size / checks));
      var cy = Math.floor(j / (size / checks));
      var on = (cx % 2) ^ (cy % 2);
      var idx = 4 * (i * size + j);
      data[idx]     = on ? 255 : 40;
      data[idx + 1] = on ? 200 : 90;
      data[idx + 2] = on ? 60  : 200;
      data[idx + 3] = 255;
    }
  }
  texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, size, size, 0,
                gl.RGBA, gl.UNSIGNED_BYTE, data);
  gl.activeTexture(gl.TEXTURE0);
  setFilter("nearest");
}

function setFilter(mode) {
  var f = (mode === "linear") ? gl.LINEAR : gl.NEAREST;
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, f);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, f);
}

// ---------------------------------------------------------------
// 5. 초기화 + UI 이벤트
// ---------------------------------------------------------------
window.onload = function init() {
  canvas = document.getElementById("gl-canvas");
  gl = canvas.getContext("webgl") || canvas.getContext("experimental-webgl");
  if (!gl) { alert("WebGL을 사용할 수 없습니다."); return; }

  gl.viewport(0, 0, canvas.width, canvas.height);
  gl.clearColor(0.1, 0.1, 0.15, 1.0);
  gl.enable(gl.DEPTH_TEST);

  programs.gouraud = makeProgram(gouraudVS, gouraudFS);
  programs.phong = makeProgram(phongVS, phongFS);

  createTexture();
  loadModel();
  bindAttributes();

  // 버튼: 회전축 선택
  document.getElementById("xButton").onclick = function () { axis = 0; };
  document.getElementById("yButton").onclick = function () { axis = 1; };
  document.getElementById("zButton").onclick = function () { axis = 2; };

  // 모델 변경
  document.getElementById("shape").onchange = function () { loadModel(); bindAttributes(); };
  document.getElementById("seg").oninput = function () {
    document.getElementById("segVal").textContent = this.value;
    loadModel(); bindAttributes();
  };

  // 라벨 갱신용
  document.getElementById("lightX").oninput = function () {
    document.getElementById("lightVal").textContent = parseFloat(this.value).toFixed(1);
  };
  document.getElementById("shine").oninput = function () {
    document.getElementById("shineVal").textContent = this.value;
  };

  document.getElementById("useTex").onchange = function () { useTexture = this.checked; };
  document.getElementById("filter").onchange = function () { setFilter(this.value); };

  render();
};

// ---------------------------------------------------------------
// 6. 렌더링
// ---------------------------------------------------------------
function render() {
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

  // 자동 회전
  if (document.getElementById("auto").checked)
    theta[axis] += parseFloat(document.getElementById("speed").value);

  // 현재 shading 방식에 맞는 프로그램 선택
  var P = programs[document.getElementById("shading").value];
  gl.useProgram(P.program);

  // 모델-뷰 행렬: 카메라를 뒤로(이동) * 회전
  var rot = mult(rotateZ(theta[2]), mult(rotateY(theta[1]), rotateX(theta[0])));
  var modelView = mult(translate(0, 0, -4), rot);
  var proj = perspective(45, canvas.width / canvas.height, 0.1, 20);

  gl.uniformMatrix4fv(P.modelViewMatrix, false, modelView);
  gl.uniformMatrix4fv(P.projectionMatrix, false, proj);

  // 광원 위치는 카메라(eye) 좌표계 기준
  var lx = parseFloat(document.getElementById("lightX").value);
  gl.uniform3f(P.lightPos, lx, 2.0, 1.0);
  gl.uniform1f(P.shininess, parseFloat(document.getElementById("shine").value));
  gl.uniform3f(P.baseColor, 0.9, 0.5, 0.2);   // 텍스쳐를 끄면 주황색
  gl.uniform1i(P.useTexture, useTexture ? 1 : 0);
  gl.uniform1i(P.tex, 0);

  gl.drawArrays(gl.TRIANGLES, 0, numVertices);
  requestAnimationFrame(render);
}
