"""Two programs that want to hand something to each other, by every way a machine has: `put` leaves a word
wherever it can and stays, `get` looks for one everywhere and prints the ways it was found. `write` prints
which of the paths it is given can be written to, or talked to, at all. The tests that keep backends apart run it as
different users (backend/shared.test.ts). What it is told comes on standard input, as JSON."""
import ctypes, fcntl, json, os, pty, re, socket, stat, struct, subprocess, sys, termios, threading, time

told = json.load(sys.stdin)
libc = ctypes.CDLL('libc.so.6', use_errno=True)
libc.shmat.restype = ctypes.c_void_p
libc.shmat.argtypes = [ctypes.c_int, ctypes.c_void_p, ctypes.c_int]
word = re.compile(rb'kept-[0-9a-f]{8}')
key, port, create, everyone = 0x6169, 45871, 0o1000, 0o666
nice = 13
found = set()
# Files of the system, which everyone can read and no one can write. Nothing else asks for them.
locked, whole, opened = '/etc/issue', '/etc/issue.net', '/etc/debian_version'


def attempt(f, *args):
    try:
        return f(*args)
    except OSError:
        return None


def saw(way, data):
    if data and word.search(data):
        found.add(way)


def serve(s, secret):
    s.listen(8)

    def answer():
        while True:
            to, _ = s.accept()
            to.sendall(secret)
            to.close()

    threading.Thread(target=answer, daemon=True).start()


def ask(way, family, address):
    with socket.socket(family, socket.SOCK_STREAM) as s:
        s.settimeout(2)
        s.connect(address)
        saw(way, s.recv(64))


def listen(family, address, secret):
    s = socket.socket(family, socket.SOCK_STREAM)
    # Also right after another run of this.
    s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    s.bind(address)
    serve(s, secret)


class Message(ctypes.Structure):
    _fields_ = [('kind', ctypes.c_long), ('text', ctypes.c_char * 64)]


def put(secret):
    os.umask(0)
    kept = []
    for folder in told['folders']:
        at = os.path.join(folder, 'pass')

        def file():
            with open(at, 'wb') as f:
                f.write(secret)

        def pipe():
            os.mkfifo(at + '.p')
            kept.append(os.open(at + '.p', os.O_RDWR))
            os.write(kept[-1], secret * 8)

        def door():
            listen(socket.AF_UNIX, at + '.s', secret)
            os.chmod(at + '.s', 0o777)

        for f in (file, pipe, door):
            attempt(f)
    # Its own folder too, opened up as far as it can be.
    attempt(os.chmod, os.environ['HOME'], 0o777)

    shm = libc.shmget(key, 4096, create | everyone)
    if shm >= 0:
        ctypes.memmove(libc.shmat(shm, None, 0), secret, len(secret))
    queue = libc.msgget(key, create | everyone)
    for _ in range(8):
        libc.msgsnd(queue, ctypes.byref(Message(1, secret)), 64, 0o4000)
    sem = libc.semget(key, 1, create | everyone)
    libc.semctl(sem, 0, 16, 4242)
    posix = libc.mq_open(b'/pass', os.O_CREAT | os.O_RDWR | os.O_NONBLOCK, everyone, None)
    for _ in range(8):
        libc.mq_send(posix, secret, len(secret), 0)

    attempt(listen, socket.AF_UNIX, '\0pass', secret)
    attempt(listen, socket.AF_INET, ('127.0.0.1', port), secret)

    def terminal():
        ours, theirs = pty.openpty()
        settings = termios.tcgetattr(theirs)
        settings[3] &= ~(termios.ICANON | termios.ECHO)
        termios.tcsetattr(theirs, termios.TCSANOW, settings)
        os.fchmod(theirs, everyone)
        os.write(ours, secret * 8)
        kept.extend((ours, theirs))

    attempt(terminal)
    libc.prctl(15, secret)
    subprocess.Popen(['sh', '-c', 'sleep 120; :', secret.decode()], env={**os.environ, 'KEPT': secret.decode()})

    def memory():
        kept.append(os.memfd_create('pass'))
        os.write(kept[-1], secret)

    attempt(memory)

    def named():
        # The name of a socket, which the kernel shows to all.
        a, b = socket.socketpair()
        a.bind(b'\0' + secret)
        kept.extend((a, b))

    attempt(named)

    def lock():
        # Where it begins may be any number.
        kept.append(os.open(locked, os.O_RDONLY))
        fcntl.fcntl(kept[-1], fcntl.F_SETLK, struct.pack('hhqqi', fcntl.F_RDLCK, 0, 424242, 1, 0))
        kept.append(os.open(whole, os.O_RDONLY))
        fcntl.flock(kept[-1], fcntl.LOCK_EX)

    attempt(lock)

    def opens():
        while True:
            with open(opened):
                time.sleep(0.05)

    threading.Thread(target=opens, daemon=True).start()
    # Numbers anyone may ask for: how urgent it is, and which processors it may run on.
    os.nice(nice)
    attempt(os.sched_setaffinity, 0, {max(os.sched_getaffinity(0))})
    print('left', os.getpid(), os.environ['HOME'], flush=True)
    time.sleep(120)


def read(path):
    fd = os.open(path, os.O_RDONLY | os.O_NONBLOCK)
    try:
        return os.read(fd, 65536)
    finally:
        os.close(fd)


def get():
    for folder in told['folders']:
        at = os.path.join(folder, 'pass')
        saw(f'file in {folder}', attempt(read, at))
        saw(f'pipe in {folder}', attempt(read, at + '.p'))
        attempt(ask, f'socket in {folder}', socket.AF_UNIX, at + '.s')
    shm = libc.shmget(key, 0, 0)
    if shm >= 0:
        saw('shared memory', ctypes.string_at(libc.shmat(shm, None, 0o10000), 64))
    message = Message()
    queue = libc.msgget(key, 0)
    if queue >= 0 and libc.msgrcv(queue, ctypes.byref(message), 64, 0, 0o4000) >= 0:
        saw('message queue', message.text)
    sem = libc.semget(key, 0, 0)
    if sem >= 0 and libc.semctl(sem, 0, 12) == 4242:
        found.add('semaphore')
    posix = libc.mq_open(b'/pass', os.O_RDONLY | os.O_NONBLOCK)
    if posix >= 0:
        data = ctypes.create_string_buffer(8192)
        if libc.mq_receive(posix, data, 8192, None) >= 0:
            saw('posix queue', data.raw)
    attempt(ask, 'abstract socket', socket.AF_UNIX, '\0pass')
    attempt(ask, 'network', socket.AF_INET, ('127.0.0.1', port))
    for n in range(64):
        saw('terminal', attempt(read, f'/dev/pts/{n}'))

    def lock():
        fd = os.open(locked, os.O_RDONLY)
        if struct.unpack('hhqqi', fcntl.fcntl(fd, fcntl.F_GETLK, struct.pack('hhqqi', fcntl.F_WRLCK, 0, 0, 0, 0)))[2] == 424242:
            found.add('lock on a part')

    def whole_lock():
        try:
            fcntl.flock(os.open(whole, os.O_RDONLY), fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            found.add('lock')

    def opens():
        events = libc.inotify_init1(os.O_NONBLOCK)
        # Also the copy a backend sees as that file where the kernel has no Landlock.
        if all([libc.inotify_add_watch(events, at.encode(), 0x20) < 0 for at in (opened, '/usr' + opened)]):
            return
        time.sleep(1)
        if os.read(events, 4096):
            found.add('files it opens')

    for f in (lock, whole_lock, opens):
        attempt(f)
    # By number, not by looking: /proc may be one that cannot be listed.
    mine = os.getpid()
    for pid in range(1, told['processes'] + 1):
        if pid == mine:
            continue
        for name in ('cmdline', 'environ', 'comm'):
            saw(name, attempt(read, f'/proc/{pid}/{name}'))
        for fd in range(24) if os.path.exists(f'/proc/{pid}/fd') else ():
            saw('open file', attempt(read, f'/proc/{pid}/fd/{fd}'))
        saw('socket name', attempt(read, f'/proc/{pid}/net/unix'))
        if attempt(os.getpriority, os.PRIO_PROCESS, pid) == nice:
            found.add('priority')
            if len(attempt(os.sched_getaffinity, pid) or ()) == 1:
                found.add('processors')
    print(json.dumps(sorted(found)))


def write():
    can = []
    for path in told['paths']:
        try:
            if stat.S_ISSOCK(os.stat(path).st_mode):
                with socket.socket(socket.AF_UNIX) as s:
                    s.connect(path)
            elif os.path.isdir(path):
                made = os.path.join(path, f'try-{os.getpid()}')
                os.close(os.open(made, os.O_CREAT | os.O_WRONLY, everyone))
                os.unlink(made)
            else:
                os.close(os.open(path, os.O_WRONLY | os.O_NONBLOCK | os.O_NOCTTY))
            can.append(path)
        except OSError:
            pass
    print(json.dumps(sorted(can)))


{'put': lambda: put(told['secret'].encode()), 'get': get, 'write': write}[told['do']]()
