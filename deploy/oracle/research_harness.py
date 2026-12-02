"""Drive VEAIX background research steps from the status Oracle instance."""
import base64
import concurrent.futures
import json
import logging
import os
from pathlib import Path
import signal
import threading
import time
import urllib.error
import urllib.request
import uuid

from cryptography.hazmat.primitives import serialization

ORIGIN = 'https://llm.veaix.com'
PREFIX = '/api/internal/research/'
CAPACITY = max(1, min(12, int(os.environ.get("VEAIX_RESEARCH_CAPACITY", "8"))))
stop = threading.Event()


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def rpc(key, action, item=None):
    data = item or {}
    stamp, nonce = str(time.time_ns() // 1_000_000), str(uuid.uuid4())
    path = PREFIX + action
    fields = [stamp, nonce, path] + [str(data.get(k, '')) for k in ('id', 'generation', 'step', 'lease')]
    proof = key.sign('\n'.join(fields).encode())
    request = urllib.request.Request(ORIGIN + path, data=json.dumps(data).encode(), headers={
        'Content-Type': 'application/json', 'User-Agent': 'VEAIX-Research-Harness/1',
        'X-Research-Time': stamp, 'X-Research-Nonce': nonce,
        'X-Research-Signature': base64.b64encode(proof).decode(),
    })
    with urllib.request.build_opener(NoRedirect).open(request, timeout=50) as response:
        for line in response:
            if line.strip():
                return json.loads(line)
    raise ConnectionError('incomplete step response')


def run():
    keyfile = Path(os.environ['CREDENTIALS_DIRECTORY']) / 'signing-key'
    key = serialization.load_pem_private_key(keyfile.read_bytes(), password=None)
    logging.info('Oracle status research harness started')
    signal.signal(signal.SIGTERM, lambda *_: stop.set())
    signal.signal(signal.SIGINT, lambda *_: stop.set())
    pending = {}
    with concurrent.futures.ThreadPoolExecutor(max_workers=CAPACITY) as pool:
        while not stop.is_set():
            delay = 10
            try:
                for task, (item, renewed) in list(pending.items()):
                    if task.done():
                        del pending[task]
                        result = task.result()
                        logging.info('job %s generation %s step %s accepted=%s more=%s', item['id'],
                                     item['generation'], item['step'], result.get('accepted'), result.get('more'))
                    elif time.monotonic() - renewed >= 20:
                        rpc(key, 'renew', item)
                        pending[task] = (item, time.monotonic())
                while len(pending) < CAPACITY and not stop.is_set():
                    item = rpc(key, 'claim')['work']
                    if not item:
                        break
                    logging.info('claimed job %s generation %s step %s', item['id'], item['generation'], item['step'])
                    pending[pool.submit(rpc, key, 'advance', item)] = (item, time.monotonic())
                if pending:
                    concurrent.futures.wait(pending, timeout=2, return_when=concurrent.futures.FIRST_COMPLETED)
                    delay = 0
            except (OSError, urllib.error.URLError, ValueError, KeyError) as error:
                # Exclude response bodies, prompts, source extracts and proofs from logs.
                logging.warning('Research coordination unavailable (%s, HTTP %s)', type(error).__name__, getattr(error, 'code', '-'))
            stop.wait(delay)


if __name__ == '__main__':
    logging.basicConfig(level=logging.INFO, format='%(levelname)s %(message)s')
    run()
