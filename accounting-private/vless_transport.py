"""Bounded per-request VLESS TCP+TLS transport for the BCSRP PHP service."""
import http.client
import io
import ipaddress
import json
import socket
import ssl
import struct
import sys
import time
import uuid
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent))
from urllib.parse import parse_qs, unquote, urlsplit

ALLOWED_HOSTS = {"api.groq.com", "generativelanguage.googleapis.com", "api.x.ai"}
MAX_RESPONSE = 524288
MAX_REQUEST = 400000


def parse_profile(uri):
    parsed = urlsplit(uri)
    query = parse_qs(parsed.query, keep_blank_values=True)
    if parsed.scheme != "vless" or not parsed.hostname or not parsed.username:
        raise ValueError("invalid_profile")
    for key in ("type", "security", "flow", "encryption", "fp", "alpn"):
        if len(query.get(key, [])) > 1:
            raise ValueError("ambiguous_profile")
    if query.get("type", ["tcp"])[0] not in ("tcp", "raw"):
        raise ValueError("requires_xray_transport")
    if query.get("security", [""])[0] != "tls":
        raise ValueError("requires_xray_security")
    if query.get("flow", [""])[0] or query.get("fp", [""])[0]:
        raise ValueError("requires_xray_flow_or_fingerprint")
    if query.get("encryption", ["none"])[0] != "none":
        raise ValueError("requires_xray_encryption")
    if query.get("allowInsecure", ["0"])[0] not in ("0", "false", ""):
        raise ValueError("insecure_tls_not_supported")
    return {
        "host": parsed.hostname, "port": parsed.port or 443,
        "uuid": uuid.UUID(unquote(parsed.username)).bytes,
        "sni": query.get("sni", [parsed.hostname])[0],
        "alpn": query.get("alpn", ["http/1.1"])[0].split(","),
    }


def exact(stream, length):
    data = bytearray()
    while len(data) < length:
        part = stream.recv(length - len(data))
        if not part:
            raise OSError("unexpected_eof")
        data.extend(part)
    return bytes(data)


def public_socket(host, port):
    addresses = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    if not addresses or any(not ipaddress.ip_address(item[4][0]).is_global for item in addresses):
        raise ValueError("public_server_required")
    last = None
    for family, kind, protocol, _, address in addresses:
        sock = socket.socket(family, kind, protocol)
        try:
            sock.settimeout(5)
            sock.connect(address)
            return sock
        except OSError as error:
            sock.close()
            last = error
    raise OSError("server_unreachable") from last


def context():
    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    ctx.load_default_certs()
    ctx.minimum_version = ssl.TLSVersion.TLSv1_2
    return ctx


class TLSChannel:
    """TLS over an existing ordered stream, including TLS-in-TLS."""
    def __init__(self, transport, host):
        self.transport = transport
        self.incoming, self.outgoing = ssl.MemoryBIO(), ssl.MemoryBIO()
        self.tls = context().wrap_bio(self.incoming, self.outgoing, server_hostname=host)
        self._perform(self.tls.do_handshake)

    def flush(self):
        while self.outgoing.pending:
            self.transport.sendall(self.outgoing.read())

    def _perform(self, operation):
        while True:
            try:
                value = operation()
                self.flush()
                return value
            except ssl.SSLWantWriteError:
                self.flush()
            except ssl.SSLWantReadError:
                self.flush()
                data = self.transport.recv(65536)
                if data:
                    self.incoming.write(data)
                else:
                    self.incoming.write_eof()

    def sendall(self, data):
        view = memoryview(data)
        while view:
            written = self._perform(lambda: self.tls.write(view))
            view = view[written:]

    def recv(self, count):
        return self._perform(lambda: self.tls.read(count))

    def makefile(self, mode):
        return io.BufferedReader(ChannelReader(self))


class ChannelReader(io.RawIOBase):
    def __init__(self, channel):
        self.channel = channel

    def readable(self):
        return True

    def readinto(self, buffer):
        data = self.channel.recv(len(buffer))
        buffer[:len(data)] = data
        return len(data)


def request(data):
    target = urlsplit(data["url"])
    if target.scheme != "https" or target.hostname not in ALLOWED_HOSTS or target.port not in (None, 443) or target.username:
        raise ValueError("target_not_allowed")
    if data.get("method") not in ("GET", "POST"):
        raise ValueError("method_not_allowed")
    try:
        profile = parse_profile(data["profile"])
    except ValueError:
        from proxy_engine import request as engine_request
        return engine_request(data)
    sock = public_socket(profile["host"], profile["port"])
    timeout = data.get("timeout", 12)
    if not isinstance(timeout, int) or timeout < 5 or timeout > 120:
        timeout = 12
    sock.settimeout(timeout)
    limit = data.get("max_response", MAX_RESPONSE)
    if not isinstance(limit, int) or limit < 1024 or limit > 2000000:
        limit = MAX_RESPONSE
    try:
        ctx = context()
        ctx.set_alpn_protocols(profile["alpn"])
        with ctx.wrap_socket(sock, server_hostname=profile["sni"]) as outer:
            destination = target.hostname.encode("ascii")
            header = b"\x00" + profile["uuid"] + b"\x00\x01" + struct.pack("!H", 443) + b"\x02" + bytes([len(destination)]) + destination
            outer.sendall(header)
            # VLESS response is sent after outbound data. TLS starts before consuming it.
            wire = VlessResponseStream(outer)
            inner = TLSChannel(wire, target.hostname)
            body = data.get("body", "").encode("utf-8")
            headers = {"Host": target.hostname, "Connection": "close",
                       "Accept-Encoding": "identity", "Content-Length": str(len(body))}
            for raw in data.get("headers", []):
                key, sep, value = raw.partition(":")
                if not sep or key.lower() not in ("authorization", "x-goog-api-key", "content-type") or "\r" in raw or "\n" in raw:
                    raise ValueError("header_not_allowed")
                headers[key] = value.strip()
            path = target.path or "/"
            if target.query:
                path += "?" + target.query
            start = data["method"] + " " + path + " HTTP/1.1\r\n"
            packet = start + "".join(key + ": " + value + "\r\n" for key, value in headers.items()) + "\r\n"
            inner.sendall(packet.encode("ascii") + body)
            response = http.client.HTTPResponse(inner)
            response.begin()
            content = response.read(limit + 1)
            if len(content) > limit:
                raise ValueError("response_too_large")
            return {"http_code": response.status, "body": content.decode("utf-8")}
    finally:
        sock.close()


class VlessResponseStream:
    def __init__(self, stream):
        self.stream = stream
        self.started = False

    def sendall(self, data):
        self.stream.sendall(data)

    def recv(self, count):
        if not self.started:
            version, size = exact(self.stream, 2)
            if version != 0:
                raise ValueError("vless_version")
            exact(self.stream, size)
            self.started = True
        return self.stream.recv(count)


def main():
    try:
        raw = sys.stdin.buffer.read(1600001)
        if len(raw) > 1600000:
            raise ValueError("request_too_large")
        data = json.loads(raw)
        if data.get("capabilities"):
            from proxy_engine import runtime_status
            runtime = runtime_status()
            answer = {"python": list(sys.version_info[:3]), "tls": ssl.OPENSSL_VERSION,
                      "supported": ["vless-tcp-tls"], "engine": runtime['available'], "engine_status": runtime['reason']}
        else:
            answer = request(data)
        print(json.dumps(answer))
    except Exception as error:
        # Configuration, API keys, addresses and remote messages never enter error output.
        reason = str(error) if isinstance(error, ValueError) and str(error).isidentifier() else type(error).__name__
        print(json.dumps({"error": reason}))
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
