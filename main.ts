/** @jsxImportSource npm:hono@3/jsx */
import { Hono } from "npm:hono@3";
import { getCookie, setCookie } from "npm:hono@3/cookie";

const app = new Hono();
const kv = await Deno.openKv();

// =======================
// CONFIGURATION
// =======================
// Password ကို ဒီမှာပြောင်းပါ သို့မဟုတ် Environment Variable ထဲထည့်ပါ
const ACCESS_PASSWORD = Deno.env.get("ACCESS_PASSWORD") || "Soekyawwin@93"; 

// =======================
// 1. ADMIN DASHBOARD & AUTH
// =======================
app.get("/", async (c) => {
  const auth = getCookie(c, "auth_token");
  if (auth === ACCESS_PASSWORD) {
    // KV Database ထဲက Link တွေကိုဆွဲထုတ်ပြမယ်
    const entries = kv.list({ prefix: ["media"] });
    const links = [];
    for await (const entry of entries) {
      links.push({ name: entry.key[1], ...entry.value });
    }
    return c.html(renderApp(links));
  }
  return c.html(renderLogin());
});

app.post("/login", async (c) => {
  const body = await c.req.parseBody();
  if (body.password === ACCESS_PASSWORD) {
    setCookie(c, "auth_token", ACCESS_PASSWORD, { path: "/", maxAge: 86400 * 7, httpOnly: true });
    return c.redirect("/");
  }
  return c.html(renderLogin(true));
});

app.get("/logout", (c) => {
    setCookie(c, "auth_token", "", { path: "/", maxAge: 0 });
    return c.redirect("/");
});

app.get("/delete/:filename", async (c) => {
    const auth = getCookie(c, "auth_token");
    if (auth !== ACCESS_PASSWORD) return c.text("Unauthorized", 401);
    
    const filename = c.req.param("filename");
    await kv.delete(["media", filename]);
    await kv.delete(["cache_link", filename]); // Cache ပါဖျက်မယ်
    return c.redirect("/");
});

// =======================
// 2. CREATE LINK API
// =======================
app.post("/api/create", async (c) => {
    const auth = getCookie(c, "auth_token");
    if (auth !== ACCESS_PASSWORD) return c.json({ success: false, error: "Unauthorized" }, 401);

    const body = await c.req.parseBody();
    let originalUrl = body.url;
    let fileName = body.name;

    if (!originalUrl) return c.json({ success: false, error: "Missing URL" });

    // Filename ရှင်းလင်းရေး
    fileName = fileName.trim().replace(/[^a-zA-Z0-9._-]/g, "_"); 
    if (!fileName.match(/\.(mp4|mkv|mov|avi|mp3|zip|rar)$/i)) fileName += ".mp4";

    // တူညီသောနာမည်ရှိမရှိ စစ်မယ်
    const existing = await kv.get(["media", fileName]);
    if (existing.value) {
        return c.json({ success: false, error: "Filename already exists!" });
    }

    const type = originalUrl.includes("mediafire.com") ? "mediafire" : "direct";

    await kv.set(["media", fileName], { 
        url: originalUrl, 
        type: type,
        created_at: new Date().toISOString()
    });

    const fullUrl = new URL(c.req.url).origin + "/" + fileName;
    return c.json({ success: true, link: fullUrl });
});

// =======================
// 3. REDIRECT ENGINE (BANDWIDTH SAVER)
// =======================
app.get("/:filename", async (c) => {
    const filename = c.req.param("filename");
    const entry = await kv.get(["media", filename]);
    const fileData = entry.value;

    if (!fileData) return c.text("File Not Found", 404);

    let targetUrl = fileData.url;

    // MediaFire ဆိုရင် Direct Link အရင်ရှာမယ်
    if (fileData.type === "mediafire") {
        const cacheKey = ["cache_link", filename];
        const cachedLink = await kv.get(cacheKey);
        
        if (cachedLink.value) {
            targetUrl = cachedLink.value;
        } else {
            // Cache မရှိရင် Scraping လုပ်မယ်
            try {
                const pageRes = await fetch(fileData.url, {
                    headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36" }
                });
                const html = await pageRes.text();
                
                // MediaFire Regex Patterns
                let match = html.match(/aria-label="Download file"\s+href="([^"]+)"/);
                if (!match) match = html.match(/id="downloadButton"\s+href="([^"]+)"/);
                if (!match) match = html.match(/class="input popsok"\s+href="([^"]+)"/);
                
                if (match && match[1]) {
                    targetUrl = match[1];
                    // Cache 3 နာရီမှတ်မယ် (Direct link သက်တမ်းကုန်တတ်လို့)
                    await kv.set(cacheKey, targetUrl, { expireIn: 10800 * 1000 });
                } else {
                    return c.text("MediaFire Link Expired or Blocked", 502);
                }
            } catch (e) {
                return c.text("Error connecting to MediaFire", 502);
            }
        }
    }

    // 🔥 အရေးကြီးဆုံးအချက်: Redirect လုပ်ခြင်း
    // User ကို Original Link ဆီ တန်းပို့လိုက်မည်။
    // Server Bandwidth မကုန်တော့ပါ။
    return c.redirect(targetUrl, 302);
});

// =======================
// UI COMPONENTS (HTML)
// =======================
function renderLogin(e=false){return `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>Login</title><script src="https://cdn.tailwindcss.com"></script></head><body class="bg-gray-900 text-white min-h-screen flex items-center justify-center"><div class="w-full max-w-sm bg-gray-800 p-8 rounded-xl border border-gray-700 text-center"><h2 class="text-xl font-bold mb-4">🔐 Admin Access</h2>${e?'<p class="text-red-500 text-sm mb-4">Wrong Password!</p>':''}<form action="/login" method="POST" class="space-y-4"><input type="password" name="password" placeholder="Password" class="w-full bg-gray-900 border border-gray-600 rounded px-4 py-2" required /><button type="submit" class="w-full bg-blue-600 hover:bg-blue-500 py-2 rounded font-bold">Login</button></form></div></body></html>`;}

function renderApp(links = []) {
  const linkListHtml = links.map(l => `
    <div class="flex items-center justify-between bg-gray-900 p-3 rounded border border-gray-700 mb-2">
        <div class="truncate w-2/3">
            <p class="text-sm font-bold text-blue-400">/${l.name}</p>
            <p class="text-[10px] text-gray-500 truncate">${l.url}</p>
        </div>
        <div>
            <a href="/${l.name}" target="_blank" class="text-green-500 hover:text-green-400 text-xs mr-2"><i class="fa-solid fa-play"></i> Test</a>
            <a href="/delete/${l.name}" onclick="return confirm('Sure?')" class="text-red-500 hover:text-red-400 text-xs"><i class="fa-solid fa-trash"></i></a>
        </div>
    </div>
  `).join('');

  return `
    <!DOCTYPE html>
    <html lang="en">
    <head>
      <meta charset="UTF-8">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
      <title>Fast Redirector</title>
      <script src="https://cdn.tailwindcss.com"></script>
      <link href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.4.0/css/all.min.css" rel="stylesheet" />
    </head>
    <body class="bg-gray-900 text-white min-h-screen flex flex-col items-center justify-center p-4">
      <div class="w-full max-w-lg bg-gray-800 p-8 rounded-2xl shadow-xl border border-gray-700 relative">
        <a href="/logout" class="absolute top-4 right-4 text-gray-500 hover:text-white text-xs">Logout</a>
        
        <h1 class="text-2xl font-bold text-center mb-6 text-white">
          <i class="fa-solid fa-bolt text-yellow-400"></i> Fast Redirector
        </h1>

        <div class="space-y-4">
            <div>
                <label class="text-xs font-bold text-gray-400">MediaFire / Direct URL</label>
                <input id="mf-link" type="text" placeholder="https://mediafire.com/file/..." class="w-full bg-gray-900 border border-gray-600 rounded-lg px-4 py-2 text-sm mt-1 focus:border-blue-500 outline-none" />
            </div>
            
            <div>
                <label class="text-xs font-bold text-gray-400">Custom Filename</label>
                <input id="file-name" type="text" placeholder="my_video (Auto adds .mp4)" class="w-full bg-gray-900 border border-gray-600 rounded-lg px-4 py-2 text-sm mt-1 focus:border-blue-500 outline-none" />
            </div>

            <button id="gen-btn" onclick="saveLink()" class="w-full bg-blue-600 hover:bg-blue-500 text-white font-bold py-2 rounded-lg transition mt-2">
                Create Redirect Link
            </button>
        </div>

        <div id="result-area" class="mt-6 hidden">
            <div class="bg-black/30 p-4 rounded-lg border border-green-500/30">
                <label class="text-xs font-bold text-green-400">Done! Share this link:</label>
                <div class="flex gap-2 mt-2">
                    <input id="final-link" readonly class="w-full bg-transparent text-sm font-mono text-white outline-none" />
                    <button onclick="copyLink()" class="text-gray-400 hover:text-white"><i class="fa-regular fa-copy"></i></button>
                </div>
            </div>
        </div>
      </div>

      <div class="w-full max-w-lg mt-6">
        <h3 class="text-gray-400 text-sm font-bold mb-2">Active Links (${links.length})</h3>
        <div class="max-h-64 overflow-y-auto">
            ${links.length > 0 ? linkListHtml : '<p class="text-gray-600 text-xs">Empty list.</p>'}
        </div>
      </div>

      <script>
        async function saveLink() {
            const url = document.getElementById('mf-link').value.trim();
            const name = document.getElementById('file-name').value.trim();
            const btn = document.getElementById('gen-btn');

            if(!url || !name) return alert("Please fill both fields!");

            btn.innerText = "Processing...";
            btn.disabled = true;

            try {
                const res = await fetch("/api/create", {
                    method: "POST",
                    headers: { "Content-Type": "application/x-www-form-urlencoded" },
                    body: new URLSearchParams({ url, name })
                });
                const data = await res.json();

                if(data.success) {
                    document.getElementById('final-link').value = data.link;
                    document.getElementById('result-area').classList.remove('hidden');
                    setTimeout(() => location.reload(), 1500);
                } else {
                    alert("Error: " + data.error);
                }
            } catch(e) {
                alert("Connection Error");
            }
            btn.innerText = "Create Redirect Link";
            btn.disabled = false;
        }

        function copyLink() {
            const copyText = document.getElementById("final-link");
            copyText.select();
            document.execCommand("copy");
            alert("Copied!");
        }
      </script>
    </body>
    </html>
  `;
}

Deno.serve(app.fetch);
