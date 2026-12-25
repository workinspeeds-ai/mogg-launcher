from pathlib import Path
import os
import re
import sys
import sysconfig

tools = Path(SPECPATH)
src = tools
label = os.environ.get('FREE_BUILD_LABEL', '2.19.4-local')
if not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_.-]{0,48}', label):
    raise ValueError('Unsafe build label')
site = Path(sysconfig.get_path('purelib'))
winrt_tables = sorted((site / 'winrt' / 'windows').rglob('_table.pywinrt'))
if len(winrt_tables) != 4:
    raise RuntimeError('Expected the four Windows Runtime metadata tables.')
extra = [(str(p), str(p.parent.relative_to(site))) for p in winrt_tables]
hidden = [
    'webview.platforms.winforms', 'webview.platforms.edgechromium', 'websockets.sync.client',
    'winrt.runtime', 'winrt.windows.foundation', 'winrt.windows.foundation.collections',
    'winrt.windows.media.control', 'winrt.windows.storage.streams', 'winrt._winrt',
    'pythonnet', 'clr', 'clr_loader', 'cryptography.hazmat.primitives.asymmetric.x25519',
]
hidden += ['launcher.' + p.stem for p in sorted((src / 'launcher').glob('*.py'))
           if p.stem not in {'__init__', 'music_posix'}]
a = Analysis(
    [str(tools / 'client.py')], pathex=[str(src), str(tools)],
    datas=[(str(src/'ui'), 'ui'), (str(src/'bundled'), 'bundled')] + extra,
    hiddenimports=hidden, excludes=['PySide6', 'PyQt5', 'PyQt6', 'tkinter', 'webview.platforms.android'],
    binaries=[], hookspath=[], runtime_hooks=[], noarchive=False, optimize=0,
)
pyz = PYZ(a.pure)
exe = EXE(
    pyz, a.scripts, [], exclude_binaries=True, name='MoggLauncher', icon=str(src/'ui'/'icon.ico'),
    debug=False, strip=False, upx=False, console=False, disable_windowed_traceback=True,
)
out = COLLECT(exe, a.binaries, a.datas, strip=False, upx=False, name=label)
