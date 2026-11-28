#include <pebble.h>

// The default 32 kB JavaScript pool runs out with this app's UI ("fxAbort memory full").
// App RAM is 128 kB on emery, and the app-message buffers take about 16 kB of it.
#define JS_STACK 6144
#define JS_SLOT 32768
#define JS_CHUNK 24576

int main(void) {
  Window *w = window_create();
  window_stack_push(w, true);

  ModdableCreationRecord cr = {
    .recordSize = sizeof(cr),
    .stack = JS_STACK,
    .slot = JS_SLOT,
    .chunk = JS_CHUNK,
#ifdef PBL_DEBUG
    // Built with `pebble build --debug`: enable the xsbug JavaScript debugger.
    .flags = kModdableCreationFlagDebug,
#endif
  };
  moddable_createMachine(&cr);

  window_destroy(w);
}
