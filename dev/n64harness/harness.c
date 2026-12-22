// N64 test harness: runs a ROM on libmupen64plus with scripted controller input, and prints words of RAM every frame.
// No sound: the core's dummy audio, mupen64plus-rsp-hle for the RSP, a video plugin (rice), and this program
// as the input plugin (its symbols are exported with -rdynamic and attached through dlopen(NULL)).
//
//   harness CORE.so RSP.so VIDEO.so ROM.z64 SCRIPT FRAMES WATCH...
//     (run it under xvfb-run: the video plugin wants a display, and the core only counts frames that get drawn)
//     SCRIPT: lines "from to buttons stick_x stick_y" (frames, inclusive; buttons as hex, BUTTONS bit layout:
//             0x10 Start, 0x20 Z, 0x40 B, 0x80 A, 0x1000 R; stick -80..80). Later lines win. '#' starts a comment.
//             "poke FRAME TYPE ADDR VALUE" writes memory at the start of that frame (TYPE: u8, u16, u32; e.g. setting
//             Mario's health to nothing, to test what happens when he dies).
//             "shot FRAME" saves a screenshot of that frame (as the core names it, in $HOME's mupen64plus screenshot folder).
//     FRAMES: how many frames to run.
//     WATCH:  what to print each frame: "f32:ADDR", "u32:ADDR", "s16:ADDR", "u16:ADDR", "s8:ADDR", "u8:ADDR"
//             (ADDR = a KSEG0 address like 0x8033B1B0). Output: "frame v1 v2 ...", one line per frame.
//
// Build: cc -O2 -rdynamic -o harness harness.c -ldl   (headers from libmupen64plus-dev)
#define M64P_CORE_PROTOTYPES
#define M64P_PLUGIN_PROTOTYPES
#include <dlfcn.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <mupen64plus/m64p_types.h>
#include <mupen64plus/m64p_plugin.h>
#include <mupen64plus/m64p_frontend.h>
#include <mupen64plus/m64p_debugger.h>

typedef struct { int from, to; unsigned buttons; int x, y; } Step;
static Step steps[4096]; static int nsteps;
typedef struct { int frame; char type[4]; uint32_t addr, value; } Poke;
static Poke pokes[256]; static int npokes;
static int shots[64], nshots;
static unsigned cur_buttons; static int cur_x, cur_y;
typedef struct { char type[4]; uint32_t addr; } Watch;
static Watch watch[32]; static int nwatch;
static int frames_to_run;
static ptr_CoreDoCommand doCommand;
static ptr_DebugMemGetPointer memPtr;

// ---- input plugin (this executable)
static CONTROL *controls;
EXPORT m64p_error CALL PluginStartup(m64p_dynlib_handle h, void *c, void (*d)(void *, int, const char *)) { return M64ERR_SUCCESS; }
EXPORT m64p_error CALL PluginShutdown(void) { return M64ERR_SUCCESS; }
EXPORT m64p_error CALL PluginGetVersion(m64p_plugin_type *t, int *v, int *api, const char **name, int *caps) {
  if (t) *t = M64PLUGIN_INPUT;
  if (v) *v = 0x010000;
  if (api) *api = 0x020100;
  if (name) *name = "rom-studio harness input";
  if (caps) *caps = 0;
  return M64ERR_SUCCESS;
}
EXPORT void CALL InitiateControllers(CONTROL_INFO info) { controls = info.Controls; controls[0].Present = 1; controls[0].Plugin = PLUGIN_NONE; }
EXPORT void CALL GetKeys(int c, BUTTONS *k) {
  k->Value = 0; if (c != 0) return;
  k->Value = cur_buttons & 0xFFFF; k->X_AXIS = cur_x; k->Y_AXIS = cur_y;
}
EXPORT void CALL ControllerCommand(int c, unsigned char *cmd) {}
EXPORT void CALL ReadController(int c, unsigned char *cmd) {}
EXPORT int CALL RomOpen(void) { return 1; }
EXPORT void CALL RomClosed(void) {}
EXPORT void CALL SDL_KeyDown(int m, int s) {}
EXPORT void CALL SDL_KeyUp(int m, int s) {}

// ---- RAM (host-endian 32-bit words)
static uint32_t rd32(uint32_t a) { uint32_t *r = memPtr(M64P_DBG_PTR_RDRAM); return r[(a & 0x7FFFFF) >> 2]; }
static void poke(const Poke *p) {
  uint32_t *r = memPtr(M64P_DBG_PTR_RDRAM), *w = &r[(p->addr & 0x7FFFFF) >> 2];
  if (!strcmp(p->type, "u32")) *w = p->value;
  else if (!strcmp(p->type, "u16")) { int sh = (p->addr & 2) ? 0 : 16; *w = (*w & ~(0xFFFFu << sh)) | ((p->value & 0xFFFF) << sh); }
  else { int sh = (3 - (p->addr & 3)) * 8; *w = (*w & ~(0xFFu << sh)) | ((p->value & 0xFF) << sh); }
}
static void print_watch(uint32_t a, const char *t) {
  uint32_t w = rd32(a & ~3u);
  if (!strcmp(t, "f32")) { float f; memcpy(&f, &w, 4); printf(" %.4f", f); }
  else if (!strcmp(t, "u32")) printf(" %u", w);
  else if (!strcmp(t, "s16") || !strcmp(t, "u16")) { uint16_t h = (a & 2) ? (w & 0xFFFF) : (w >> 16); printf(" %d", t[0] == 's' ? (int)(int16_t)h : (int)h); }
  else { int sh = (3 - (a & 3)) * 8; uint8_t b = (w >> sh) & 0xFF; printf(" %d", t[0] == 's' ? (int)(int8_t)b : (int)b); }
}

static void on_frame(unsigned int n) {
  static int started;
  if (!started) { int off = 0; started = 1; doCommand(M64CMD_CORE_STATE_SET, M64CORE_SPEED_LIMITER, &off); } // as fast as it goes
  for (int i = 0; i < npokes; i++) if (pokes[i].frame == (int)n) poke(&pokes[i]);
  for (int i = 0; i < nshots; i++) if (shots[i] == (int)n) doCommand(M64CMD_TAKE_NEXT_SCREENSHOT, 0, NULL);
  // the input for the next frame
  cur_buttons = 0; cur_x = cur_y = 0;
  for (int i = 0; i < nsteps; i++) if ((int)n >= steps[i].from && (int)n <= steps[i].to) { cur_buttons = steps[i].buttons; cur_x = steps[i].x; cur_y = steps[i].y; }
  printf("%u", n); for (int i = 0; i < nwatch; i++) print_watch(watch[i].addr, watch[i].type); printf("\n");
  if ((int)n >= frames_to_run) doCommand(M64CMD_STOP, 0, NULL);
}

static void *must(void *p, const char *what) { if (!p) { fprintf(stderr, "harness: %s: %s\n", what, dlerror()); exit(2); } return p; }
static void quiet(void *c, int level, const char *msg) { if (level <= M64MSG_ERROR) fprintf(stderr, "core: %s\n", msg); }

static void *plugin(const char *path, void *core, const char *what) {
  void *h = must(dlopen(path, RTLD_NOW), what);
  m64p_error (*start)(m64p_dynlib_handle, void *, void (*)(void *, int, const char *)) = must(dlsym(h, "PluginStartup"), what);
  start(core, NULL, quiet);
  return h;
}

int main(int argc, char **argv) {
  if (argc < 7) { fprintf(stderr, "usage: harness CORE.so RSP.so VIDEO.so ROM SCRIPT FRAMES WATCH...\n"); return 1; }
  const char *core_path = argv[1], *rsp_path = argv[2], *video_path = argv[3], *rom_path = argv[4], *script_path = argv[5];
  frames_to_run = atoi(argv[6]);
  for (int i = 7; i < argc && nwatch < 32; i++) { char *c = strchr(argv[i], ':'); if (!c) continue; snprintf(watch[nwatch].type, 4, "%.*s", (int)(c - argv[i]), argv[i]); watch[nwatch++].addr = strtoul(c + 1, NULL, 0); }

  FILE *sf = fopen(script_path, "r"); if (!sf) { perror(script_path); return 1; }
  char line[256];
  while (fgets(line, sizeof line, sf) && nsteps < 4096) {
    char *h = strchr(line, '#'); if (h) *h = 0;
    Poke pk; char ty[8];
    if (sscanf(line, " poke %d %3s %i %i", &pk.frame, ty, (int *)&pk.addr, (int *)&pk.value) == 4) { snprintf(pk.type, 4, "%s", ty); if (npokes < 256) pokes[npokes++] = pk; continue; }
    int sf_; if (sscanf(line, " shot %d", &sf_) == 1) { if (nshots < 64) shots[nshots++] = sf_; continue; }
    Step st; if (sscanf(line, "%d %d %x %d %d", &st.from, &st.to, &st.buttons, &st.x, &st.y) == 5) steps[nsteps++] = st;
  }
  fclose(sf);

  void *core = must(dlopen(core_path, RTLD_NOW | RTLD_GLOBAL), "core");
  ptr_CoreStartup startup = must(dlsym(core, "CoreStartup"), "CoreStartup");
  ptr_CoreAttachPlugin attach = must(dlsym(core, "CoreAttachPlugin"), "CoreAttachPlugin");
  doCommand = must(dlsym(core, "CoreDoCommand"), "CoreDoCommand");
  memPtr = must(dlsym(core, "DebugMemGetPointer"), "DebugMemGetPointer");
  if (startup(0x020001, NULL, NULL, NULL, quiet, NULL, NULL)) { fprintf(stderr, "harness: core startup failed\n"); return 2; }

  FILE *rf = fopen(rom_path, "rb"); if (!rf) { perror(rom_path); return 1; }
  fseek(rf, 0, SEEK_END); long size = ftell(rf); fseek(rf, 0, SEEK_SET);
  unsigned char *rom = malloc(size); if (fread(rom, 1, size, rf) != (size_t)size) return 1; fclose(rf);
  if (doCommand(M64CMD_ROM_OPEN, (int)size, rom)) { fprintf(stderr, "harness: ROM didn't open\n"); return 2; }

  void *video = plugin(video_path, core, "video"), *rsp = plugin(rsp_path, core, "rsp");
  void *self = must(dlopen(NULL, RTLD_NOW), "self");
  if (attach(M64PLUGIN_GFX, video) || attach(M64PLUGIN_INPUT, self) || attach(M64PLUGIN_RSP, rsp)) { fprintf(stderr, "harness: plugins didn't attach\n"); return 2; }

  doCommand(M64CMD_SET_FRAME_CALLBACK, 0, (void *)on_frame);
  doCommand(M64CMD_EXECUTE, 0, NULL); // returns when on_frame stops it
  doCommand(M64CMD_ROM_CLOSE, 0, NULL);
  fflush(stdout);
  return 0;
}
