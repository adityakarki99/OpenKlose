"""Speaks narration.json with Gemini's text-to-speech, one WAV per scene, and
writes timing.json for record.mjs and assemble.py: each scene's length, and when
each of its sentences starts.

    GEMINI_API_KEY=… python3 voice.py [out-dir] [scene …]

GEMINI_VOICE picks another of Gemini's voices. GEMINI_TTS_URL sends the same
request to a gateway instead; one that adds the key itself needs no GEMINI_API_KEY.
"""
import base64, json, os, re, subprocess, sys, time, urllib.error, urllib.request, wave
from concurrent.futures import ThreadPoolExecutor

HERE = os.path.dirname(os.path.abspath(__file__))
out_dir = sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, '.work', 'audio')
narration = json.load(open(os.path.join(HERE, 'narration.json')))
scenes = sys.argv[2:] or list(narration)
MODEL = 'gemini-3.8-flash-tts'
URL = os.environ.get('GEMINI_TTS_URL', f'https://generativelanguage.googleapis.com/v1beta/models/{MODEL}:generateContent')
VOICE = os.environ.get('GEMINI_VOICE', 'Achird')
# Left to itself the voice says the name differently from line to line.
SAY_AS = [('Klose', 'Close'), ('klose', 'close')]
# The same direction for every scene, so the takes sound like one reading.
STYLE = ('A developer showing a friend a tool they like. Warm, relaxed and conversational, at an easy, '
         'even pace, with a short pause between sentences. Not an advert.')


def speak(scene):
    text = narration[scene]
    for written, said in SAY_AS:
        text = text.replace(written, said)
    body = {
        'contents': [{'role': 'user', 'parts': [{'text': text, 'speechMetadata': {'style': STYLE}}]}],
        'generationConfig': {
            'responseModalities': ['AUDIO'],
            'speechConfig': {'voiceConfig': {'prebuiltVoiceConfig': {'voiceName': VOICE}}},
        },
    }
    headers = {'Content-Type': 'application/json', 'User-Agent': 'demo-video'}
    if os.environ.get('GEMINI_API_KEY'):
        headers['x-goog-api-key'] = os.environ['GEMINI_API_KEY']
    request = urllib.request.Request(URL, json.dumps(body).encode(), headers)
    for attempt in range(3):
        try:
            with urllib.request.urlopen(request, timeout=90) as response:
                answer = json.load(response)
            break
        except urllib.error.HTTPError as error:
            if error.code not in (429, 500, 503) or attempt == 2:
                sys.exit(f'{scene}: Gemini answered {error.code}: {error.read().decode()[:400]}')
            time.sleep(4 * (attempt + 1))
    path = os.path.join(out_dir, f'{scene}.wav')
    with open(path, 'wb') as f:
        f.write(base64.b64decode(answer['candidates'][0]['content']['parts'][0]['inlineData']['data']))
    with wave.open(path) as w:
        length = round(w.getnframes() / w.getframerate(), 2)
    return scene, {'length': length, 'sentences': sentence_starts(path, narration[scene], length)}


def sentence_starts(path, text, length):
    """When each sentence starts: a guess from its share of the letters, moved to a real pause: near, and long for choice."""
    sentences = [s for s in re.split(r'(?<=[.!?])\s+', text) if s.strip()]
    log = subprocess.run(['ffmpeg', '-hide_banner', '-i', path, '-af', 'silencedetect=n=-38dB:d=0.2', '-f', 'null', '-'],
                         check=True, capture_output=True, text=True).stderr
    pauses = [(float(t), float(d)) for t, d in re.findall(r'silence_end: ([0-9.]+) \| silence_duration: ([0-9.]+)', log)]
    starts, said = [0.0], 0
    for sentence in sentences[:-1]:
        said += len(sentence)
        guess = length * said / sum(map(len, sentences))
        later = [(t, d) for t, d in pauses if t > starts[-1] + 0.4]
        near = min(later, key=lambda p: abs(p[0] - guess) - p[1], default=(guess, 0))[0]
        starts.append(round(near if abs(near - guess) < 1.5 else guess, 2))
    return starts


os.makedirs(out_dir, exist_ok=True)
with ThreadPoolExecutor(4) as pool:
    timing = dict(pool.map(speak, scenes))
timing_path = os.path.join(out_dir, 'timing.json')
known = json.load(open(timing_path)) if os.path.exists(timing_path) else {}
json.dump({**known, **timing}, open(timing_path, 'w'), indent=2)
for scene, t in timing.items():
    print(f"  {scene:8s} {t['length']:6.2f}s  sentences at {t['sentences']}")
