"""按下以後 20 秒還沒開好：看網頁的程序正在做什麼"""
import re, subprocess, sys, time
out = sys.argv[1]; count = 0
while True:
    time.sleep(5)
    try: lines = open(f'{out}/page.log', encoding='utf-8').read().splitlines()
    except OSError: continue
    def last(text): return max([line[:12] for line in lines if text in line], default='')
    begun, ended = last('】按下'), last('】開好了')
    if not begun or ended > begun: continue
    now = time.strftime('%H:%M:%S', time.gmtime())
    sec = lambda t: int(t[:2]) * 3600 + int(t[3:5]) * 60 + int(t[6:8])
    if sec(now) - sec(begun) < 20 or count >= 8: continue
    count += 1
    pids = subprocess.run(['pgrep', '-f', 'WebKit.WebContent'], capture_output=True, text=True).stdout.split()
    with open(f'{out}/stuck-{count}.txt', 'w') as file:
        file.write(f'{now} begun {begun} pids {pids}\n' + subprocess.run(['sh', '-c', 'ps aux -r | head -15; uptime'], capture_output=True, text=True).stdout)
        busy = subprocess.run(['sh', '-c', "ps -axo pid,pcpu,comm -r | grep -i webkit | head -4"], capture_output=True, text=True).stdout
        file.write(busy)
        for line in busy.splitlines()[:3]:
            pid = line.split()[0]; name = f'/tmp/s{pid}.txt'
            subprocess.run(['sample', pid, '3', '-file', name], capture_output=True, timeout=60)
            try: text = open(name).read()
            except OSError: text = '?'
            file.write(f'===== {line}\n' + text[:60000] + '\n')
    time.sleep(25)
