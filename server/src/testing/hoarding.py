"""A program that takes more memory than it may in a way that shows on none of its processes, or on many, for
backend/hoard.test.ts. Its one argument says which way. It prints what stopped it, and stays."""
import ctypes, mmap, os, socket, sys, time

MB = 1 << 20
piece = bytes(MB)
libc = ctypes.CDLL('libc.so.6', use_errno=True)
kept = []
# In all, so that where nothing stops it the machine the tests run on goes on.
wanted, many = 1200, 16


def failed(n):
    if n < 0:
        raise OSError(ctypes.get_errno(), '')
    return n


def memfd():
    for _ in range(wanted // 60):
        kept.append(os.memfd_create('x'))
        for _ in range(60):
            os.write(kept[-1], piece)


def unmapped(fd, flags):
    """Shared, written, and let go of but for the first page."""
    for _ in range(wanted // 60):
        at = mmap.mmap(fd, 60 * MB, flags=flags)
        kept.append(at)
        for _ in range(60):
            at.write(piece)
        at.madvise(mmap.MADV_DONTNEED)


def system_v():
    libc.shmat.restype = ctypes.c_void_p
    libc.shmdt.argtypes = [ctypes.c_void_p]
    for _ in range(wanted // 60):
        at = libc.shmat(failed(libc.shmget(0, 60 * MB, 0o1600)), None, 0)
        ctypes.memset(at, 1, 60 * MB)
        libc.shmdt(at)


def stuffed(fd):
    os.set_blocking(fd, False)
    held = 0
    try:
        while True:
            held += os.write(fd, bytes(65536))
    except BlockingIOError:
        return held


def spread(fill):
    """In many processes, each with all the files it can have."""
    for _ in range(many):
        try:
            if os.fork():
                continue
        except OSError:
            break
        try:
            held = 0
            while held < wanted * MB / many:
                held += fill()
        except OSError:
            pass
        time.sleep(120)
    raise OSError(0, '')


def sockets():
    def fill():
        pair = socket.socketpair()
        kept.append(pair)
        for s in pair:
            try:
                s.setsockopt(socket.SOL_SOCKET, socket.SO_SNDBUF, 1 << 24)
            except OSError:
                pass
        return sum(stuffed(s.fileno()) for s in pair)

    spread(fill)


def pipes():
    def fill():
        kept.append(os.pipe())
        return stuffed(kept[-1][1])

    spread(fill)


def ordinary():
    """No process takes more than one may. All together they take about 1.5 GB a second."""
    for _ in range(many):
        if not os.fork():
            while 2 * len(kept) < wanted / many:
                kept.append(b'x' * 2 * MB)
                time.sleep(0.02)
            time.sleep(120)
    time.sleep(120)


ways = {
    'ordinary': ordinary,
    'memfd': memfd,
    'shared': lambda: unmapped(-1, mmap.MAP_SHARED | mmap.MAP_ANONYMOUS),
    'zero': lambda: unmapped(os.open('/dev/zero', os.O_RDWR), mmap.MAP_SHARED),
    'system v': system_v,
    'sockets': sockets,
    'pipes': pipes,
}
try:
    ways[sys.argv[1]]()
    print('nothing', flush=True)
except OSError as e:
    print(e.errno, flush=True)
time.sleep(120)
