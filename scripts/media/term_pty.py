#!/usr/bin/env python3
"""Spawn a real PTY with exact rows x cols and relay base64 chunks over JSONL."""
import base64
import fcntl
import json
import os
import pty
import select
import signal
import struct
import subprocess
import sys
import termios
import threading


def main():
    rows, cols = int(sys.argv[1]), int(sys.argv[2])
    cmd = sys.argv[3:]
    master, slave = pty.openpty()
    fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack("HHHH", rows, cols, 0, 0))
    proc = subprocess.Popen(cmd, stdin=slave, stdout=slave, stderr=slave, close_fds=True)
    os.close(slave)

    def read_stdin():
        for line in sys.stdin:
            try:
                data = json.loads(line).get("input", "")
                if data:
                    os.write(master, data.encode("utf-8"))
            except Exception:
                pass

    threading.Thread(target=read_stdin, daemon=True).start()

    try:
        while True:
            ready, _, _ = select.select([master], [], [], 0.05)
            if ready:
                try:
                    chunk = os.read(master, 65536)
                    if not chunk:
                        break
                    sys.stdout.write(json.dumps({"output": base64.b64encode(chunk).decode("ascii")}) + "\n")
                    sys.stdout.flush()
                except OSError:
                    break
            if proc.poll() is not None:
                # Drain any remaining bytes after exit
                while True:
                    ready, _, _ = select.select([master], [], [], 0.02)
                    if not ready:
                        break
                    try:
                        chunk = os.read(master, 65536)
                        if not chunk:
                            break
                        sys.stdout.write(json.dumps({"output": base64.b64encode(chunk).decode("ascii")}) + "\n")
                        sys.stdout.flush()
                    except OSError:
                        break
                break
    finally:
        try:
            os.close(master)
        except OSError:
            pass
        if proc.poll() is None:
            try:
                proc.send_signal(signal.SIGTERM)
                proc.wait(timeout=2)
            except Exception:
                proc.kill()


if __name__ == "__main__":
    main()
