import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = 45820;
const HOST = '127.0.0.1';
const BASE_URL = `http://${HOST}:${PORT}`;

function getProfileDir() {
  if (process.platform === 'win32' && process.env.LOCALAPPDATA) {
    return path.join(process.env.LOCALAPPDATA, 'IrujoLegalToolsNavigator', 'BrowserProfile');
  }
  return path.join(os.homedir(), '.irujo-legal-tools-navigator-profile');
}

function ensureProfilePreferences(profileDir) {
  const defaultDir = path.join(profileDir, 'Default');
  const prefsPath = path.join(defaultDir, 'Preferences');
  fs.mkdirSync(defaultDir, { recursive: true });
  if (!fs.existsSync(prefsPath)) {
    const initialPrefs = {
      bookmark_bar: {
        show_on_all_tabs: true,
      },
      credentials_enable_service: true,
      profile: {
        password_manager_enabled: true,
        name: 'Irujo Legal Tools',
      },
      browser: {
        has_seen_welcome_page: true,
        check_default_browser: false,
      },
    };
    fs.writeFileSync(prefsPath, JSON.stringify(initialPrefs, null, 2), 'utf8');
  }
}

function findSignedBrowserExecutable() {
  if (process.platform === 'win32') {
    const programFiles = process.env.ProgramFiles || 'C:\\Program Files';
    const programFilesX86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
    const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');

    const candidates = [
      path.join(programFiles, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(programFilesX86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(localAppData, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(programFilesX86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(programFiles, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    ];

    for (const candidate of candidates) {
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    }
  } else if (process.platform === 'darwin') {
    const macCandidates = [
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    ];
    for (const candidate of macCandidates) {
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  return null;
}

function openBrowserWindow(urls) {
  const profileDir = getProfileDir();
  ensureProfilePreferences(profileDir);
  const browserPath = findSignedBrowserExecutable();

  if (browserPath) {
    const args = [
      `--user-data-dir=${profileDir}`,
      '--no-first-run',
      '--no-default-browser-check',
      ...urls,
    ];
    const child = spawn(browserPath, args, {
      detached: true,
      stdio: 'ignore',
      windowsHide: false,
    });
    child.unref();
    return;
  }

  if (process.platform === 'win32') {
    const child = spawn('explorer.exe', [urls[0]], {
      detached: true,
      stdio: 'ignore',
    });
    child.unref();
  }
}

function pingExistingHost() {
  return new Promise((resolve) => {
    const req = http.get(`${BASE_URL}/api/ping`, { timeout: 600 }, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
  });
}

function startLocalServer() {
  const mimeTypes = {
    '.html': 'text/html; charset=utf-8',
    '.mjs': 'application/javascript; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
  };

  const server = http.createServer((req, res) => {
    const reqPath = (req.url || '/').split('?')[0];

    if (reqPath === '/api/ping') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true, app: 'Irujo Legal Tools - Navigator' }));
      return;
    }

    let targetFile = 'newtab.html';
    if (reqPath === '/converter' || reqPath === '/converter.html') {
      targetFile = 'converter.html';
    } else if (reqPath === '/iniciar' || reqPath === '/Iniciar_Navigator.html') {
      targetFile = 'Iniciar_Navigator.html';
    } else if (reqPath !== '/' && reqPath !== '/newtab' && reqPath !== '/newtab.html') {
      const safeRel = path.normalize(reqPath).replace(/^(\.\.[/\\])+/, '');
      const candidate = path.join(__dirname, safeRel);
      if (candidate.startsWith(__dirname) && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        const ext = path.extname(candidate).toLowerCase();
        res.writeHead(200, { 'Content-Type': mimeTypes[ext] || 'application/octet-stream' });
        fs.createReadStream(candidate).pipe(res);
        return;
      }
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Archivo no encontrado');
      return;
    }

    const filePath = path.join(__dirname, targetFile);
    if (!fs.existsSync(filePath)) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(`Falta ${targetFile} en la carpeta del paquete.`);
      return;
    }

    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    fs.createReadStream(filePath).pipe(res);
  });

  server.listen(PORT, HOST, () => {
    openBrowserWindow([`${BASE_URL}/newtab`, `${BASE_URL}/converter`]);
  });

  server.on('error', () => {
    openBrowserWindow([`${BASE_URL}/newtab`]);
  });
}

async function main() {
  const isBackground = process.argv.includes('--background');
  const alreadyRunning = await pingExistingHost();

  if (alreadyRunning) {
    openBrowserWindow([`${BASE_URL}/newtab`, `${BASE_URL}/converter`]);
    process.exit(0);
  }

  if (!isBackground) {
    const child = spawn(process.execPath, [__filename, '--background'], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    });
    child.unref();
    process.exit(0);
  }

  startLocalServer();
}

main().catch(() => process.exit(1));
