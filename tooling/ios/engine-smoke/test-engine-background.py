#!/usr/bin/env python3
"""Run production EngineLifecycle against a synthetic loopback HTTP peer on macOS.

Exercises actual host messages/acknowledgements, not a second boolean model.
Does not start PiP, a phone task, or a real user engine.
"""
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

if sys.platform != 'darwin':
    raise SystemExit('Requires the macOS Foundation/Swift toolchain')
root = Path(__file__).resolve().parents[3]
source = (root / 'app/ios/Runner/EngineChannel.swift').read_text()
production = source[source.index('private final class EngineLifecycle:'):source.index('/// dsh/runtime:')]
posts = {}
transient_failures = 0


class Peer(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def do_GET(self):
        global transient_failures
        if self.path == '/transient':
            transient_failures = 2
            self.send_response(200)
            self.send_header('Content-Length', '0')
            self.end_headers()
            return
        if self.path == '/stop':
            self.send_response(200)
            self.send_header('Content-Length', '0')
            self.end_headers()
            def stop():
                self.server.shutdown()
                self.server.server_close()
            threading.Thread(target=stop, daemon=True).start()
            return
        self.send_response(303)
        self.send_header('Set-Cookie', 'dsh-auth-test=synthetic')
        self.end_headers()

    def do_POST(self):
        global transient_failures
        value = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        assert self.headers['Cookie'] == 'dsh-auth-test=synthetic'
        assert self.path == '/dsh-go/v1/lifecycle'
        if transient_failures:
            transient_failures -= 1
            self.close_connection = True
            return
        posts[value['revision']] = value
        # The bridge normalizes foreground observations to no background grant.
        host = {**value, 'computePermission': (
            'granted' if not value['foreground'] and value['computePermission'] == 'granted' else 'denied')}
        response = json.dumps({
            'v': 1, 'observationRevision': value['revision'], 'host': host,
            'nativeHost': {'available': 1, 'clockFailed': 0},
            'closed': False, 'blocked': False,
        }).encode()
        self.send_response(200)
        self.send_header('Content-Length', str(len(response)))
        self.end_headers()
        self.wfile.write(response)


fixture = r'''
@main struct BackgroundFixture {
  static func main() throws {
    let queue = DispatchQueue(label: "engine-background-fixture")
    var restarts = 0
    var failedProbes = 0
    var lifecycle: EngineLifecycle!
    let allowServer = { _ = FileManager.default.createFile(atPath: CommandLine.arguments[2], contents: Data()) }
    lifecycle = EngineLifecycle(queue: queue, updateNative: { _, _ in }, changed: {
      if lifecycle.failure != nil {
        failedProbes += 1
        if failedProbes == 2 { allowServer() }
      }
    }, lostServer: {
      precondition(lifecycle.status()["acknowledgedRevision"] as? Int != nil, "initial startup must not restart before readiness")
      restarts += 1
      allowServer()
    })
    func phase(_ name: String, _ change: () -> Void) throws {
      queue.sync(execute: change)
      let deadline = Date().addingTimeInterval(25)
      while Date() < deadline {
        let state = queue.sync { lifecycle.status() }
        if let revision = state["revision"] as? Int,
           state["acknowledgedRevision"] as? Int == revision {
          let data = try JSONSerialization.data(withJSONObject: ["name": name, "revision": revision])
          print(String(decoding: data, as: UTF8.self))
          return
        }
        Thread.sleep(forTimeInterval: 0.01)
      }
      throw NSError(domain: "background-fixture", code: 1)
    }
    queue.sync { lifecycle.observe(foreground: true) }
    try phase("initial-foreground") { lifecycle.runtime(baseUrl: CommandLine.arguments[1], token: "synthetic") }
    precondition(queue.sync { restarts == 0 }, "initial startup must not restart a server that has not acknowledged readiness")
    let revision = queue.sync { lifecycle.status()["revision"] as! Int }
    queue.sync { lifecycle.observe(foreground: true) }
    precondition(queue.sync { lifecycle.status()["revision"] as! Int } == revision, "duplicate foreground observations must not cancel in-flight synchronization")
    try phase("background-idle") { lifecycle.observe(foreground: false) }
    try phase("pip") { lifecycle.observe(pictureInPicture: true) }
    try phase("both") { lifecycle.observe(continued: true) }
    try phase("continued-survives-pip-stop") { lifecycle.observe(pictureInPicture: false) }
    try phase("both-again") { lifecycle.observe(pictureInPicture: true) }
    try phase("pip-survives-continued-stop") { lifecycle.observe(continued: false) }
    try phase("neither") { lifecycle.observe(pictureInPicture: false) }
    try phase("audio") { lifecycle.observe(backgroundAudio: true, backgroundLocation: false) }
    try phase("audio-and-location") { lifecycle.observe(backgroundAudio: true, backgroundLocation: true) }
    try phase("location-survives-audio-stop") { lifecycle.observe(backgroundAudio: false, backgroundLocation: true) }
    try phase("enhanced-off") { lifecycle.observe(backgroundAudio: false, backgroundLocation: false) }
    try phase("audio-and-pip") {
      lifecycle.observe(backgroundAudio: true, backgroundLocation: false)
      lifecycle.observe(pictureInPicture: true)
    }
    try phase("pip-survives-audio-stop") { lifecycle.observe(backgroundAudio: false, backgroundLocation: false) }
    try phase("audio-and-pip-again") { lifecycle.observe(backgroundAudio: true, backgroundLocation: false) }
    try phase("audio-survives-pip-stop") { lifecycle.observe(pictureInPicture: false) }
    try phase("audio-and-continued") { lifecycle.observe(continued: true) }
    try phase("continued-survives-audio-stop") { lifecycle.observe(backgroundAudio: false, backgroundLocation: false) }
    try phase("location-and-continued") { lifecycle.observe(backgroundAudio: false, backgroundLocation: true) }
    try phase("location-survives-continued-stop") { lifecycle.observe(continued: false) }
    try phase("all-off") { lifecycle.observe(backgroundAudio: false, backgroundLocation: false) }
    try phase("voice-call") { lifecycle.observe(voiceCall: true) }
    try phase("voice-call-and-pip") { lifecycle.observe(pictureInPicture: true) }
    try phase("voice-call-survives-pip-stop") { lifecycle.observe(pictureInPicture: false) }
    try phase("voice-call-off") { lifecycle.observe(voiceCall: false) }
    try phase("foreground") { lifecycle.observe(foreground: true) }
    try phase("background-again") { lifecycle.observe(foreground: false) }
    let armed = DispatchSemaphore(value: 0)
    URLSession.shared.dataTask(with: URL(string: CommandLine.arguments[1] + "/transient")!) { _, _, _ in armed.signal() }.resume()
    precondition(armed.wait(timeout: .now() + 5) == .success)
    try phase("transient-resume") { lifecycle.observe(foreground: true) }
    precondition(queue.sync { restarts == 0 }, "stale wake connections must not restart a healthy engine")
    try phase("background-before-loss") { lifecycle.observe(foreground: false) }
    let stopped = DispatchSemaphore(value: 0)
    URLSession.shared.dataTask(with: URL(string: CommandLine.arguments[1] + "/stop")!) { _, _, _ in stopped.signal() }.resume()
    precondition(stopped.wait(timeout: .now() + 5) == .success)
    queue.sync { lifecycle.observe(foreground: true) }
    let deadline = Date().addingTimeInterval(5)
    while Date() < deadline && queue.sync(execute: { restarts == 0 }) { Thread.sleep(forTimeInterval: 0.01) }
    precondition(queue.sync { restarts == 1 }, "a previously ready listener must still recover after connection loss")
    queue.sync { lifecycle.runtime(baseUrl: nil, token: nil) }
  }
}
'''

server = ThreadingHTTPServer(('127.0.0.1', 0), Peer, bind_and_activate=False)
server.server_bind()
def serve():
    deadline = time.monotonic() + 15
    while not ready_marker.exists() and time.monotonic() < deadline:
        time.sleep(0.01)
    server.server_activate()
    server.serve_forever()
thread = threading.Thread(target=serve, daemon=True)
try:
    with tempfile.TemporaryDirectory(prefix='dsh-engine-background-') as temporary:
        temporary = Path(temporary)
        swift = temporary / 'check.swift'
        executable = temporary / 'check'
        ready_marker = temporary / 'allow-server'
        swift.write_text('import Foundation\n' + production + fixture)
        subprocess.run(['xcrun', 'swiftc', '-swift-version', '5', '-parse-as-library', str(swift), '-o', str(executable)], check=True)
        thread.start()
        run = subprocess.run([str(executable), f'http://127.0.0.1:{server.server_port}', str(ready_marker)], text=True, capture_output=True, timeout=60)
        sys.stdout.write(run.stdout)
        sys.stderr.write(run.stderr)
        run.check_returncode()
    seen = [json.loads(line) for line in run.stdout.splitlines()]
    assert seen.pop(0)['name'] == 'initial-foreground'
    assert len(seen) == 28, 'all source transitions must be acknowledged'
    granted = {
        'pip', 'both', 'continued-survives-pip-stop', 'both-again', 'pip-survives-continued-stop',
        'audio', 'audio-and-location', 'location-survives-audio-stop', 'audio-and-pip',
        'pip-survives-audio-stop', 'audio-and-pip-again', 'audio-survives-pip-stop',
        'audio-and-continued', 'continued-survives-audio-stop', 'location-and-continued',
        'location-survives-continued-stop',
        'voice-call', 'voice-call-and-pip', 'voice-call-survives-pip-stop',
    }
    for step in seen:
        post = posts[step['revision']]
        allowed = step['name'] in granted
        assert post['computePermission'] == ('granted' if allowed else 'denied'), step['name']
        assert post['foreground'] == (step['name'] in {'foreground', 'transient-resume'}), step['name']
        assert post['operation'] == 'host'
    print('PASS: lifecycle acknowledgements preserve independent grants and recover stale wake connections without restarting')
finally:
    server.shutdown()
    server.server_close()
