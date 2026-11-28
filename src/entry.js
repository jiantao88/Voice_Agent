import './styles/theme.css';
import './index.css';
import './styles/workspace.css';
import './styles/report.css';
import './styles/studio.css';
if (new URLSearchParams(location.search).has('floating')) {
  import('./renderer/floating.js');
} else if (window.electronAPI) {
  import('./renderer.js');
} else {
  // The desktop UI may be inspected in a browser, but never simulates recording.
  document.querySelector('#statusText').textContent = '桌面界面预览 · 录音和知识库功能请在桌面应用中使用';
  document.querySelectorAll('button,input,select').forEach(el => { el.disabled = true; });
}
