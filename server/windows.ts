// Bundled with the server entry. Python runs isolated, with no shell or client-supplied code.
// A file name alone cannot establish ownership. Check the byte lock, file users,
// process birth time, image, same-user SID, command and ancestry before offering a takeover.
export const windowsHelper = String.raw`
import ctypes as c, os, json, sys, re
from ctypes import wintypes as w
from contextlib import contextmanager

kernel = c.WinDLL('kernel32', use_last_error=True)
nt = c.WinDLL('ntdll')
parse = c.WinDLL('shell32').CommandLineToArgvW
parse.restype = c.POINTER(w.LPWSTR)
security = c.WinDLL('advapi32')
kernel.CreateFileW.restype = kernel.OpenProcess.restype = w.HANDLE
kernel.GetCurrentProcess.restype = w.HANDLE
uuid = re.compile('[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}')
root = os.path.join(sys.argv[1], 'thread-writer-locks')
daemon = int(sys.argv[2])

@contextmanager
def handle(value):
    if not value or value == w.HANDLE(-1).value:
        raise c.WinError(c.get_last_error())
    h = w.HANDLE(value)
    try:
        yield h
    finally:
        kernel.CloseHandle(h)

def owners(thread):
    if not uuid.fullmatch(thread):
        raise ValueError()
    path = os.path.join(root, thread + '.lock')
    raw = kernel.CreateFileW(path, 0x80000000, 7, None, 3, 0, None)
    if raw == w.HANDLE(-1).value and c.get_last_error() in (2, 3):
        return []
    with handle(raw) as h:
        # Non-blocking shared lock of one byte. Never delete or break a writer's lock.
        ov = (c.c_size_t * 8)()
        if kernel.LockFileEx(h, 1, 0, 1, 0, ov):
            kernel.UnlockFileEx(h, 0, 1, 0, ov)
            return []
        if c.get_last_error() != 33:
            raise OSError()
        status = (c.c_size_t * 2)()
        ids = (c.c_size_t * 256)()
        if nt.NtQueryInformationFile(h, status, ids, c.sizeof(ids), 47) != 0:
            raise OSError()
        count = c.c_uint32.from_buffer(ids).value
        if count < 1 or count >= len(ids):
            raise OSError()
        return sorted(set(ids[1:1 + count]) - {os.getpid()})

def user(proc):
    token = w.HANDLE()
    if not security.OpenProcessToken(proc, 8, c.byref(token)):
        raise OSError()
    with handle(token.value) as h:
        value = c.create_string_buffer(1024)
        if not security.GetTokenInformation(h, 1, value, len(value), c.byref(w.DWORD())):
            raise OSError()
        sid = c.c_void_p.from_buffer(value)
        return c.string_at(sid, security.GetLengthSid(sid))

def created(proc):
    start = c.c_uint64()
    others = (c.c_uint64 * 3)()
    if not kernel.GetProcessTimes(proc, c.byref(start), c.byref(others,0), c.byref(others,8), c.byref(others,16)):
        raise OSError()
    return start.value

def parent(proc):
    info = (c.c_size_t * 6)()
    if nt.NtQueryInformationProcess(proc, 0, info, c.sizeof(info), None) != 0:
        raise OSError()
    return info[5]

def owned_by_paseo(proc):
    pid, latest = parent(proc), created(proc)
    for _ in range(16):
        if pid == daemon:
            return True
        if not pid or pid == 4:
            return False
        raw = kernel.OpenProcess(0x1000, False, pid)
        if not raw:
            return False
        with handle(raw) as ancestor:
            if created(ancestor) > latest:
                return False
            latest, pid = created(ancestor), parent(ancestor)
    raise OSError()

def is_server(proc):
    name = c.create_unicode_buffer(32768)
    if not kernel.QueryFullProcessImageNameW(proc, 0, name, c.byref(w.DWORD(len(name)))):
        return False
    if os.path.basename(name.value).lower() != 'codex.exe':
        return False
    if user(proc) != user(w.HANDLE(kernel.GetCurrentProcess())):
        return False
    cmd = c.create_string_buffer(262144)
    if nt.NtQueryInformationProcess(proc, 60, cmd, len(cmd), None) != 0:
        return False
    args = c.wstring_at(c.c_void_p.from_buffer(cmd, 8).value, c.c_uint16.from_buffer(cmd).value // 2)
    count = c.c_int()
    parsed = parse(args, c.byref(count))
    if not parsed:
        return False
    try:
        argv = parsed[1:count.value]
        while len(argv) >= 2 and argv[0] in ('-c','--config','--enable','--disable'):
            argv = argv[2:]
        return bool(argv and argv[0] == 'app-server')
    finally:
        kernel.LocalFree(c.cast(parsed, c.c_void_p))

def inspect(thread, expected, full):
    pids = owners(thread)
    if not pids:
        return dict(kind='free')
    if len(pids) != 1 or pids[0] in (daemon, os.getpid()):
        return dict(kind='unknown')
    pid = pids[0]
    with handle(kernel.OpenProcess(0x1000 | (0x100001 if expected else 0), False, pid)) as proc:
        if not is_server(proc):
            return dict(kind='unknown')
        kind = 'paseo' if owned_by_paseo(proc) else 'external'
        if not full and not expected:
            return dict(kind=kind)
        threads = sorted(name[:-5] for name in os.listdir(root)
                         if name.endswith('.lock') and uuid.fullmatch(name[:-5]) and pid in owners(name[:-5]))
        if thread not in threads:
            return dict(kind='unknown')
        stamp = [pid, str(created(proc)), threads, kind]
        if expected:
            if kind == 'paseo' and len(threads) != 1:
                return dict(kind='changed')
            if stamp != expected or owners(thread) != [pid] or owned_by_paseo(proc) != (kind == 'paseo'):
                return dict(kind='changed')
            # Same open process handle as the one inspected above. Never kill a tree or by image name.
            if not kernel.TerminateProcess(proc, 1) or kernel.WaitForSingleObject(proc, 2000) != 0:
                return dict(kind='unknown')
            return dict(kind='released')
        return dict(kind=kind, stamp=stamp)

for line in sys.stdin:
    try:
        q = json.loads(line)
        result = inspect(q['thread'], q.get('expected'), q.get('full', True))
    except Exception:
        result = dict(kind='unknown')
    print(json.dumps(result), flush=True)
`;
