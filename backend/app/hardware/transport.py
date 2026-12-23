from time import sleep
from typing import Protocol

from .emulator import Emulator
from .protocol import BAUD, MAX_FRAME


class Transport(Protocol):
    def exchange(self, request: bytes, timeout: float) -> bytes: ...
    def close(self) -> None: ...


class VirtualTransport:
    def __init__(self, delay_ms=0, emulator=None):
        self.emulator = emulator or Emulator()
        self.delay = delay_ms / 1000
        self.inject = None
        self.closed = False

    def exchange(self, request, timeout):
        if self.closed:
            raise OSError("Transport closed")
        failure, self.inject = self.inject, None
        if failure == "disconnect":
            self.close()
            raise OSError("Emulated disconnection")
        if failure == "timeout" or self.delay >= timeout:
            sleep(timeout)
            raise TimeoutError("Virtual timeout")
        if self.delay:
            sleep(self.delay)
        if failure == "malformed":
            return b"invalid response\n"
        if failure == "fault":
            self.emulator.stop("injected_device_fault")
        return self.emulator.exchange(request)

    def close(self):
        self.emulator.stop(self.emulator.fault)
        self.closed = True


def serial_ports():
    from serial.tools import list_ports

    return [{"device": port.device, "description": port.description} for port in sorted(list_ports.comports())]


class UsbSerialTransport:
    """Prepared transport. The Phase 12.1 controller never constructs it."""

    def __init__(self, port):
        from serial import Serial

        if port not in {entry["device"] for entry in serial_ports()}:
            raise ValueError("Select an explicitly discovered host port.")
        device = Serial(port=None, baudrate=BAUD)
        device.port = port
        device.dtr = False
        device.rts = False
        device.open()
        self.device = device

    def exchange(self, request, timeout):
        self.device.timeout = timeout
        self.device.write_timeout = timeout
        self.device.write(request)
        reply = self.device.read_until(b"\n", MAX_FRAME + 1)
        if not reply:
            raise TimeoutError("No response on the selected serial port.")
        return reply

    def close(self):
        self.device.close()
