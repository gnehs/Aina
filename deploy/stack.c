/*
 * Where /proc is not there, glibc cannot say where the first thread's stack is, and Bun ends at its start.
 * The same answer without reading /proc/self/maps. This keeps nobody apart: a process without it does not start.
 */
#define _GNU_SOURCE
#include <dlfcn.h>
#include <pthread.h>
#include <stdint.h>
#include <sys/resource.h>
#include <sys/syscall.h>
#include <unistd.h>
extern void *__libc_stack_end;
int pthread_getattr_np(pthread_t t, pthread_attr_t *a) {
  static int (*next)(pthread_t, pthread_attr_t *);
  if (!next) next = (int (*)(pthread_t, pthread_attr_t *))dlsym(RTLD_NEXT, "pthread_getattr_np");
  if (getpid() != (int)syscall(SYS_gettid) || !pthread_equal(t, pthread_self())) return next(t, a);
  struct rlimit r;
  if (getrlimit(RLIMIT_STACK, &r)) return next(t, a);
  size_t page = sysconf(_SC_PAGESIZE);
  size_t size = r.rlim_cur == RLIM_INFINITY ? 8u << 20 : r.rlim_cur & -page;
  uintptr_t top = ((uintptr_t)__libc_stack_end & -page) + page;
  int failed = pthread_attr_init(a);
  return failed ? failed : pthread_attr_setstack(a, (void *)(top - size), size);
}
