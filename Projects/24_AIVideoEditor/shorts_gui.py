import json
import math
import os
import random
import re
import shutil
import subprocess
import sys
import threading
import tkinter as tk
from tkinter import filedialog, messagebox, scrolledtext, ttk
import urllib.error
import urllib.parse
import urllib.request
import wave

BASE_DIR = r"C:\Users\Ansa\Claude\Projects\24_AIVideoEditor"
REMO_DIR = os.path.join(BASE_DIR, "remotion-shorts")
PUB_DIR = os.path.join(REMO_DIR, "public")
SRC_DIR = os.path.join(REMO_DIR, "src")
WHISPER_SCRIPT = os.path.join(BASE_DIR, "whisper_cues.py")
LLM_CFG_PATH = os.path.join(BASE_DIR, "llm_config.json")

PROVIDER_DEFAULTS = {
    "OpenRouter": {
        "url": "https://openrouter.ai/api/v1/chat/completions",
        "model": "openrouter/free",
        "env_key": "OPENROUTER_API_KEY",
    },
    "Ollama Local": {
        "url": "http://localhost:11434/v1/chat/completions",
        "model": "llama3.2",
        "env_key": "",
    },
    "OpenAI": {
        "url": "https://api.openai.com/v1/chat/completions",
        "model": "gpt-4o-mini",
        "env_key": "OPENAI_API_KEY",
    },
    "Custom OpenAI-Compatible": {
        "url": "http://localhost:8000/v1/chat/completions",
        "model": "default",
        "env_key": "",
    },
}

TOPIC_PRESETS = {
    "apollo 11": {
        "title": "Apollo 11: First Steps on the Moon",
        "era": "July 20, 1969 • Sea of Tranquility",
        "kicker": "July 20, 1969 • Sea of Tranquility",
        "summary": "After four days in space and minutes of low-fuel descent, Apollo 11 touched down on the lunar surface.",
        "script_lines": [
            "On July 20, 1969, Apollo 11 neared the lunar surface with computer alarms sounding and fuel running low.",
            "Launched four days earlier atop a Saturn V rocket, the crew had already crossed a quarter million miles of space.",
            "As the Eagle lunar module descended toward the Sea of Tranquility, boulders blocked the planned landing zone.",
            "Commander Neil Armstrong took manual control, gliding past craters while fuel warnings ticked down to seconds.",
            "At 4:17 PM EDT, a contact light flickered on and Armstrong radioed: Houston, Tranquility Base here, the Eagle has landed.",
            "Hours later, humanity watched its first footsteps pressed into the quiet lunar dust.",
            "In less than nine minutes of powered descent, an impossible engineering gamble became history.",
        ],
        "scene_prompts": [
            "Vertical 9:16 dramatic archival photograph style of the Saturn V rocket lifting off at launch complex with bright exhaust plume and billowing smoke, dark upper and lower zones for title and captions, no text.",
            "Vertical 9:16 monochrome archival lunar surface view showing the Apollo 11 Eagle lander on cratered grey regolith beneath a pitch-black sky, crisp sunlight and long shadows, no text.",
            "Vertical 9:16 historic lunar EVA scene showing an astronaut in a pressurized spacesuit walking across the dusty Moon surface near the lander ladder, dark lower margin for captions, no text.",
        ],
        "yt_title": "How Apollo 11 Landed on the Moon With Seconds of Fuel Left (1969)",
        "yt_desc": "On July 20, 1969, NASA's Apollo 11 mission landed the lunar module Eagle on the Sea of Tranquility after navigating crater hazards and low-fuel warnings in the final descent.\n\n#History #SpaceHistory #Apollo11 #MoonLanding #HistoryShorts #1969",
    },
}


class LLMClient:
    def chat_json(self, endpoint: str, model: str, api_key: str, system_prompt: str, user_prompt: str, timeout: int = 45) -> dict:
        url = (endpoint or "").strip()
        if not url:
            raise RuntimeError("LLM endpoint URL is empty.")

        headers = {"Content-Type": "application/json"}
        key = (api_key or "").strip()
        if key:
            headers["Authorization"] = f"Bearer {key}"
        if "openrouter.ai" in url.lower():
            headers["HTTP-Referer"] = "http://localhost"
            headers["X-Title"] = "Remotion Shorts Local Studio"

        payload = {
            "model": (model or "").strip() or "openrouter/free",
            "temperature": 0.7,
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ],
        }

        req = urllib.request.Request(
            url,
            data=json.dumps(payload).encode("utf-8"),
            headers=headers,
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                raw = resp.read().decode("utf-8", errors="replace")
        except urllib.error.HTTPError as e:
            body = e.read().decode("utf-8", errors="replace") if e.fp else ""
            raise RuntimeError(f"HTTP {e.code} from LLM endpoint: {body[:300]}")
        except Exception as e:
            raise RuntimeError(f"LLM request failed: {e}")

        data = json.loads(raw)
        content = ""
        if isinstance(data, dict):
            choices = data.get("choices") or []
            if choices and isinstance(choices[0], dict):
                msg = choices[0].get("message") or {}
                content = msg.get("content") or choices[0].get("text") or ""
            elif "message" in data and isinstance(data["message"], dict):
                content = data["message"].get("content") or ""

        if not content.strip():
            raise RuntimeError("LLM returned an empty response.")

        cleaned = re.sub(r"^```(?:json)?\s*|\s*```$", "", content.strip(), flags=re.IGNORECASE | re.MULTILINE)
        match = re.search(r"\{.*\}", cleaned, flags=re.DOTALL)
        json_str = match.group(0) if match else cleaned
        return json.loads(json_str)


class DetailGeneratorFramework:
    def match_preset(self, topic: str) -> dict | None:
        low = (topic or "").strip().lower()
        for key, preset in TOPIC_PRESETS.items():
            if key in low:
                return preset
        return None

    def generate_fallback(self, topic: str, era_place: str = "") -> dict:
        clean_topic = re.sub(r"\s+", " ", (topic or "").strip()) or "Historical Event"
        preset = self.match_preset(clean_topic)
        if preset:
            place_part = (era_place or "").strip() or preset["era"]
            return {
                "title": preset["title"],
                "era": place_part,
                "kicker": preset["kicker"],
                "summary": preset["summary"],
                "script": "\n\n".join(preset["script_lines"]),
                "scene_prompts": preset["scene_prompts"],
                "yt_title": preset["yt_title"],
                "yt_desc": preset["yt_desc"],
            }

        place_part = (era_place or "").strip() or "Historical Era"
        short_title = clean_topic if len(clean_topic) <= 48 else clean_topic[:45].rstrip() + "..."
        kicker = place_part if "•" in place_part else f"{place_part} • History Short"
        summary = f"Key events, turning points, and lasting impact of {clean_topic} ({place_part})."
        script_lines = [
            f"{clean_topic} began under conditions that tested everyone involved from the start.",
            f"In {place_part}, shifting circumstances quickly turned routine plans into a high-stakes test.",
            "Key figures on the ground had to make rapid decisions with incomplete information.",
            "What happened next altered the course of events far beyond initial expectations.",
            "Later accounts and historical records revealed details that were missed at first.",
            "Once the immediate crisis passed, wider consequences began to take shape.",
            f"Today, {clean_topic} stands out as a pivotal moment in {place_part}.",
        ]
        prompts = [
            f"Vertical 9:16 historical scene depicting the opening setup of {clean_topic} in {place_part}, dramatic lighting, dark upper and lower zones for title and captions, no text.",
            f"Vertical 9:16 historical scene showing the turning point of {clean_topic} in {place_part}, period details, clean dark lower area for subtitles, no text.",
            f"Vertical 9:16 reflective scene capturing the aftermath and impact of {clean_topic} in {place_part}, calm composition, clean space for end card, no text.",
        ]
        return {
            "title": short_title,
            "era": place_part,
            "kicker": kicker,
            "summary": summary,
            "script": "\n\n".join(script_lines),
            "scene_prompts": prompts,
            "yt_title": f"{short_title} ({place_part})"[:95],
            "yt_desc": f"{script_lines[0]} {script_lines[-1]}\n\n#History #HistoryShorts #WorldHistory",
        }


class ShortsStudioGUI:
    def __init__(self, root: tk.Tk):
        self.root = root
        self.root.title("Remotion Shorts Local Studio — Any-LLM Pipeline")
        self.root.geometry("1020x940")
        self.busy = False
        self.llm = LLMClient()
        self.generator = DetailGeneratorFramework()
        self._suppress_trace = False
        self._manual_fields: set[str] = set()
        self._last_topic_seen = ""

        self._build_ui()
        self._load_llm_config()
        self._refresh_projects()

    def _build_ui(self):
        pad = {"padx": 10, "pady": 4}

        llm_frame = ttk.LabelFrame(self.root, text="0. Any-LLM Connector (OpenRouter / Ollama / OpenAI / Custom)")
        llm_frame.pack(fill="x", **pad)

        ttk.Label(llm_frame, text="Provider:").grid(row=0, column=0, sticky="w", padx=8, pady=4)
        self.provider_var = tk.StringVar(value="OpenRouter")
        provider_cb = ttk.Combobox(llm_frame, textvariable=self.provider_var, values=list(PROVIDER_DEFAULTS.keys()), width=24, state="readonly")
        provider_cb.grid(row=0, column=1, sticky="w", padx=4, pady=4)
        provider_cb.bind("<<ComboboxSelected>>", lambda _e: self._apply_provider_defaults())

        ttk.Label(llm_frame, text="Endpoint URL:").grid(row=0, column=2, sticky="w", padx=6, pady=4)
        self.endpoint_var = tk.StringVar(value=PROVIDER_DEFAULTS["OpenRouter"]["url"])
        ttk.Entry(llm_frame, textvariable=self.endpoint_var, width=42).grid(row=0, column=3, columnspan=2, sticky="ew", padx=4, pady=4)

        ttk.Label(llm_frame, text="Model:").grid(row=1, column=0, sticky="w", padx=8, pady=4)
        self.model_var = tk.StringVar(value=PROVIDER_DEFAULTS["OpenRouter"]["model"])
        ttk.Entry(llm_frame, textvariable=self.model_var, width=26).grid(row=1, column=1, sticky="ew", padx=4, pady=4)

        ttk.Label(llm_frame, text="API Key:").grid(row=1, column=2, sticky="w", padx=6, pady=4)
        self.api_key_var = tk.StringVar()
        ttk.Entry(llm_frame, textvariable=self.api_key_var, show="*", width=28).grid(row=1, column=3, sticky="ew", padx=4, pady=4)

        llm_btns = ttk.Frame(llm_frame)
        llm_btns.grid(row=1, column=4, sticky="e", padx=6, pady=4)
        ttk.Button(llm_btns, text="Test LLM", command=lambda: self._run_bg(self._test_llm)).pack(side="left", padx=2)
        ttk.Button(llm_btns, text="Save LLM Config", command=self._save_llm_config).pack(side="left", padx=2)

        llm_frame.columnconfigure(1, weight=1)
        llm_frame.columnconfigure(3, weight=1)

        gen_frame = ttk.LabelFrame(self.root, text="1. Topic & Detail Generator")
        gen_frame.pack(fill="x", **pad)

        ttk.Label(gen_frame, text="Topic:").grid(row=0, column=0, sticky="w", padx=8, pady=4)
        self.topic_var = tk.StringVar(value="Apollo 11 Moon Landing")
        self.topic_var.trace_add("write", self._on_topic_typed)
        ttk.Entry(gen_frame, textvariable=self.topic_var, width=32).grid(row=0, column=1, sticky="ew", padx=4, pady=4)

        ttk.Label(gen_frame, text="Era / Place:").grid(row=0, column=2, sticky="w", padx=6, pady=4)
        self.era_var = tk.StringVar(value="July 20, 1969 • Sea of Tranquility")
        self.era_var.trace_add("write", lambda *_a: self._mark_manual("era"))
        ttk.Entry(gen_frame, textvariable=self.era_var, width=32).grid(row=0, column=3, sticky="ew", padx=4, pady=4)

        ttk.Button(gen_frame, text="Generate with LLM", command=lambda: self._run_bg(self._generate_with_llm)).grid(row=0, column=4, padx=8, pady=4)

        gen_row2 = ttk.Frame(gen_frame)
        gen_row2.grid(row=1, column=0, columnspan=5, sticky="ew", padx=6, pady=(0, 4))
        ttk.Button(gen_row2, text="Offline Preset / Fallback", command=self._apply_fallback).pack(side="left", padx=3)
        self.keep_manual_var = tk.BooleanVar(value=True)
        ttk.Checkbutton(gen_row2, text="Keep Manual Edits", variable=self.keep_manual_var).pack(side="left", padx=10)
        ttk.Button(gen_row2, text="Clear Manual Lock", command=self._clear_manual_locks).pack(side="left", padx=3)
        ttk.Button(gen_row2, text="Create Folder + Save Files", command=self._click_save_all_to_folder).pack(side="right", padx=3)

        gen_frame.columnconfigure(1, weight=1)
        gen_frame.columnconfigure(3, weight=1)

        proj_frame = ttk.LabelFrame(self.root, text="2. Short Folder & Composition Props")
        proj_frame.pack(fill="x", **pad)

        ttk.Label(proj_frame, text="Folder:").grid(row=0, column=0, sticky="w", padx=8, pady=3)
        self.proj_var = tk.StringVar()
        self.proj_combo = ttk.Combobox(proj_frame, textvariable=self.proj_var, width=42)
        self.proj_combo.grid(row=0, column=1, sticky="ew", padx=4, pady=3)
        self.proj_combo.bind("<<ComboboxSelected>>", lambda _e: self._load_project_files())
        ttk.Button(proj_frame, text="Browse...", command=self._browse_project).grid(row=0, column=2, padx=4, pady=3)
        ttk.Button(proj_frame, text="Refresh", command=self._refresh_projects).grid(row=0, column=3, padx=6, pady=3)

        ttk.Label(proj_frame, text="Title:").grid(row=1, column=0, sticky="w", padx=8, pady=3)
        self.title_var = tk.StringVar(value="Apollo 11: First Steps on the Moon")
        self.title_var.trace_add("write", lambda *_a: self._mark_manual("title"))
        ttk.Entry(proj_frame, textvariable=self.title_var).grid(row=1, column=1, columnspan=3, sticky="ew", padx=4, pady=3)

        ttk.Label(proj_frame, text="Kicker:").grid(row=2, column=0, sticky="w", padx=8, pady=3)
        self.kicker_var = tk.StringVar(value="July 20, 1969 • Sea of Tranquility")
        self.kicker_var.trace_add("write", lambda *_a: self._mark_manual("kicker"))
        ttk.Entry(proj_frame, textvariable=self.kicker_var).grid(row=2, column=1, columnspan=3, sticky="ew", padx=4, pady=3)

        ttk.Label(proj_frame, text="End Summary:").grid(row=3, column=0, sticky="w", padx=8, pady=3)
        self.summary_var = tk.StringVar(value="After four days in space and minutes of low-fuel descent, Apollo 11 touched down on the lunar surface.")
        self.summary_var.trace_add("write", lambda *_a: self._mark_manual("summary"))
        ttk.Entry(proj_frame, textvariable=self.summary_var).grid(row=3, column=1, columnspan=3, sticky="ew", padx=4, pady=3)

        ttk.Label(proj_frame, text="Output MP4:").grid(row=4, column=0, sticky="w", padx=8, pady=3)
        self.out_var = tk.StringVar(value=r"out\apollo_11_first_steps_on_the_moon.mp4")
        ttk.Entry(proj_frame, textvariable=self.out_var).grid(row=4, column=1, columnspan=3, sticky="ew", padx=4, pady=3)

        proj_frame.columnconfigure(1, weight=1)

        broll_frame = ttk.LabelFrame(self.root, text="2b. B-roll (Pexels — optional, opt-in; free key at pexels.com/api)")
        broll_frame.pack(fill="x", **pad)
        ttk.Label(broll_frame, text="Pexels API Key:").grid(row=0, column=0, sticky="w", padx=8, pady=4)
        self.pexels_key_var = tk.StringVar()
        ttk.Entry(broll_frame, textvariable=self.pexels_key_var, show="*", width=38).grid(row=0, column=1, sticky="ew", padx=4, pady=4)
        self.use_broll_var = tk.BooleanVar(value=False)
        ttk.Checkbutton(broll_frame, text="Use b-roll in render (falls back to AI stills)", variable=self.use_broll_var).grid(row=0, column=2, sticky="w", padx=10, pady=4)
        ttk.Button(broll_frame, text="Fetch B-roll", command=lambda: self._run_bg(self._step_broll)).grid(row=0, column=3, padx=8, pady=4)
        broll_frame.columnconfigure(1, weight=1)

        tabs = ttk.Notebook(self.root)
        tabs.pack(fill="both", expand=False, **pad)

        tab_script = ttk.Frame(tabs)
        self.script_text = scrolledtext.ScrolledText(tab_script, height=5, wrap="word", font=("Segoe UI", 10))
        self.script_text.pack(fill="both", expand=True, padx=6, pady=6)
        tabs.add(tab_script, text="Narration Script (narration.txt)")

        tab_prompts = ttk.Frame(tabs)
        self.prompts_text = scrolledtext.ScrolledText(tab_prompts, height=5, wrap="word", font=("Segoe UI", 9))
        self.prompts_text.pack(fill="both", expand=True, padx=6, pady=6)
        tabs.add(tab_prompts, text="3 Scene Prompts (1.png - 3.png)")

        tab_yt = ttk.Frame(tabs)
        self.yt_text = scrolledtext.ScrolledText(tab_yt, height=5, wrap="word", font=("Segoe UI", 9))
        self.yt_text.pack(fill="both", expand=True, padx=6, pady=6)
        tabs.add(tab_yt, text="YouTube Shorts Metadata")

        btn_bar = ttk.Frame(self.root)
        btn_bar.pack(fill="x", padx=10, pady=4)

        self.btn_save = ttk.Button(btn_bar, text="Save Script", command=self._save_script)
        self.btn_save.pack(side="left", padx=2)

        self.btn_imgs = ttk.Button(btn_bar, text="Pick / Build 1-3.png", command=self._pick_or_build_scenes)
        self.btn_imgs.pack(side="left", padx=2)

        self.btn_genimgs = ttk.Button(btn_bar, text="AI Images (free)", command=lambda: self._run_bg(self._step_generate_images))
        self.btn_genimgs.pack(side="left", padx=2)

        self.btn_tts = ttk.Button(btn_bar, text="1. TTS (.wav)", command=lambda: self._run_bg(self._step_tts))
        self.btn_tts.pack(side="left", padx=2)

        self.btn_whisper = ttk.Button(btn_bar, text="2. Whisper (.json)", command=lambda: self._run_bg(self._step_whisper))
        self.btn_whisper.pack(side="left", padx=2)

        self.btn_render = ttk.Button(btn_bar, text="3. Render MP4", command=lambda: self._run_bg(self._step_render))
        self.btn_render.pack(side="left", padx=2)

        self.btn_all = ttk.Button(btn_bar, text="Run Full Pipeline", command=lambda: self._run_bg(self._step_all))
        self.btn_all.pack(side="right", padx=2)

        log_box = ttk.LabelFrame(self.root, text="Live Log")
        log_box.pack(fill="both", expand=True, **pad)
        self.log_text = scrolledtext.ScrolledText(log_box, height=9, wrap="word", state="disabled", font=("Consolas", 9))
        self.log_text.pack(fill="both", expand=True, padx=8, pady=6)

    def _apply_provider_defaults(self):
        p = self.provider_var.get()
        cfg = PROVIDER_DEFAULTS.get(p)
        if not cfg:
            return
        self.endpoint_var.set(cfg["url"])
        self.model_var.set(cfg["model"])
        env_var = cfg.get("env_key") or ""
        if env_var and os.environ.get(env_var):
            self.api_key_var.set(os.environ[env_var])

    def _save_llm_config(self):
        cfg = {
            "provider": self.provider_var.get(),
            "endpoint": self.endpoint_var.get().strip(),
            "model": self.model_var.get().strip(),
            "api_key": self.api_key_var.get().strip(),
            "pexels_api_key": self.pexels_key_var.get().strip(),
        }
        with open(LLM_CFG_PATH, "w", encoding="utf-8") as f:
            json.dump(cfg, f, indent=2)
        self._log(f"Saved LLM configuration to {LLM_CFG_PATH}")

    def _load_llm_config(self):
        if os.path.exists(LLM_CFG_PATH):
            try:
                with open(LLM_CFG_PATH, "r", encoding="utf-8") as f:
                    cfg = json.load(f)
                if cfg.get("provider"):
                    self.provider_var.set(cfg["provider"])
                if cfg.get("endpoint"):
                    self.endpoint_var.set(cfg["endpoint"])
                if cfg.get("model"):
                    self.model_var.set(cfg["model"])
                if cfg.get("api_key"):
                    self.api_key_var.set(cfg["api_key"])
                if cfg.get("pexels_api_key"):
                    self.pexels_key_var.set(cfg["pexels_api_key"])
                return
            except Exception:
                pass
        for env_name in ("OPENROUTER_API_KEY", "OPENAI_API_KEY"):
            if os.environ.get(env_name):
                self.api_key_var.set(os.environ[env_name])
                break

    def _mark_manual(self, field_name: str):
        if not self._suppress_trace:
            self._manual_fields.add(field_name)

    def _clear_manual_locks(self):
        self._manual_fields.clear()
        self._log("Cleared manual edit locks.")

    def _set_var_programmatic(self, var: tk.StringVar, value: str):
        self._suppress_trace = True
        try:
            var.set(value)
        finally:
            self._suppress_trace = False

    def _on_topic_typed(self, *_args):
        if self._suppress_trace:
            return
        topic = self.topic_var.get().strip()
        if topic == self._last_topic_seen:
            return
        self._last_topic_seen = topic
        preset = self.generator.match_preset(topic)
        if preset and ("era" not in self._manual_fields or not self.keep_manual_var.get()):
            self._set_var_programmatic(self.era_var, preset["era"])

    def _log(self, msg: str):
        def append():
            self.log_text.configure(state="normal")
            self.log_text.insert("end", msg + "\n")
            self.log_text.see("end")
            self.log_text.configure(state="disabled")
        self.root.after(0, append)

    def _set_busy(self, state: bool):
        def toggle():
            self.busy = state
            for b in (self.btn_save, self.btn_imgs, self.btn_tts, self.btn_whisper, self.btn_render, self.btn_all):
                b.configure(state="disabled" if state else "normal")
        self.root.after(0, toggle)

    def _run_bg(self, fn):
        if self.busy:
            return
        def worker():
            self._set_busy(True)
            try:
                fn()
            except Exception as exc:
                self._log(f"[ERROR] {exc}")
                self.root.after(0, lambda: messagebox.showerror("Error", str(exc)))
            finally:
                self._set_busy(False)
        threading.Thread(target=worker, daemon=True).start()

    def _test_llm(self):
        self._log(f"Testing {self.provider_var.get()} -> {self.endpoint_var.get().strip()} (model={self.model_var.get().strip()})...")
        obj = self.llm.chat_json(
            endpoint=self.endpoint_var.get(),
            model=self.model_var.get(),
            api_key=self.api_key_var.get(),
            system_prompt="Reply strictly in JSON with {\"status\":\"ok\",\"note\":\"short reply\"}.",
            user_prompt="Say ready in 3 words.",
            timeout=25,
        )
        self._log(f"LLM test succeeded: {obj}")

    def _apply_package_to_ui(self, pkg: dict):
        keep = self.keep_manual_var.get()
        if not keep or "era" not in self._manual_fields:
            if pkg.get("era"):
                self._set_var_programmatic(self.era_var, str(pkg["era"]))
        if not keep or "title" not in self._manual_fields:
            if pkg.get("title"):
                self._set_var_programmatic(self.title_var, str(pkg["title"]))
        if not keep or "kicker" not in self._manual_fields:
            if pkg.get("kicker"):
                self._set_var_programmatic(self.kicker_var, str(pkg["kicker"]))
        if not keep or "summary" not in self._manual_fields:
            if pkg.get("summary"):
                self._set_var_programmatic(self.summary_var, str(pkg["summary"]))

        slug = re.sub(r"[^a-z0-9]+", "_", (self.title_var.get() or "history_short").lower()).strip("_") or "history_short"
        self.out_var.set(rf"out\{slug}.mp4")

        script_val = pkg.get("script") or ""
        if isinstance(script_val, list):
            script_val = "\n\n".join(str(x) for x in script_val)
        self.script_text.delete("1.0", "end")
        self.script_text.insert("1.0", str(script_val).strip())

        prompts_val = pkg.get("scene_prompts") or []
        if isinstance(prompts_val, list):
            prompts_txt = "\n\n".join(f"Scene {i+1} ({i+1}.png): {p}" for i, p in enumerate(prompts_val[:3]))
        else:
            prompts_txt = str(prompts_val)
        self.prompts_text.delete("1.0", "end")
        self.prompts_text.insert("1.0", prompts_txt.strip())

        yt_title = str(pkg.get("yt_title") or self.title_var.get()).strip()
        yt_desc = str(pkg.get("yt_desc") or "").strip()
        self.yt_text.delete("1.0", "end")
        self.yt_text.insert("1.0", f"Title: {yt_title}\n\nDescription:\n{yt_desc}")

    def _generate_with_llm(self):
        topic = self.topic_var.get().strip() or "Historical Event"
        era = self.era_var.get().strip() or "Specify Era & Location"
        self._log(f"Generating package via LLM ({self.model_var.get().strip()}) for '{topic}'...")

        sys_prompt = (
            "You are a concise script and visual prompt writer for vertical 9:16 YouTube Shorts (~45 seconds of spoken narration). "
            "Respond ONLY with valid JSON containing keys: "
            "\"title\" (short string), \"kicker\" (date/place string), \"summary\" (1-2 sentence end-card summary), "
            "\"script\" (6-7 short spoken sentences separated by blank lines, ~110-130 words total, no stage directions), "
            "\"scene_prompts\" (array of exactly 3 vertical 9:16 visual prompts for 1.png, 2.png, 3.png with no baked-in text), "
            "\"yt_title\" (catchy YouTube Shorts title under 95 chars), \"yt_desc\" (concise description + 5-6 hashtags)."
        )
        usr_prompt = f"Topic: {topic}\nEra / Place: {era}"

        try:
            raw_obj = self.llm.chat_json(
                endpoint=self.endpoint_var.get(),
                model=self.model_var.get(),
                api_key=self.api_key_var.get(),
                system_prompt=sys_prompt,
                user_prompt=usr_prompt,
            )
            pkg = {
                "title": raw_obj.get("title") or topic,
                "era": era,
                "kicker": raw_obj.get("kicker") or era,
                "summary": raw_obj.get("summary") or f"Key events and impact of {topic}.",
                "script": raw_obj.get("script") or "",
                "scene_prompts": raw_obj.get("scene_prompts") or [],
                "yt_title": raw_obj.get("yt_title") or topic,
                "yt_desc": raw_obj.get("yt_desc") or "",
            }
            self.root.after(0, lambda: self._apply_package_to_ui(pkg))
            self._log("LLM generated script, 3 scene prompts, and metadata.")
        except Exception as exc:
            self._log(f"LLM unavailable ({exc}); applying local preset/fallback.")
            fb = self.generator.generate_fallback(topic, era)
            self.root.after(0, lambda: self._apply_package_to_ui(fb))

    def _apply_fallback(self):
        fb = self.generator.generate_fallback(self.topic_var.get(), self.era_var.get())
        self._apply_package_to_ui(fb)
        self._log("Applied local preset/fallback details.")

    def _click_save_all_to_folder(self):
        topic = self.topic_var.get().strip() or "New History Short"
        safe_name = re.sub(r'[\\/:*?"<>|]+', "", topic).strip().replace(" ", "_")
        existing = [
            d for d in os.listdir(BASE_DIR)
            if os.path.isdir(os.path.join(BASE_DIR, d)) and d != "remotion-shorts" and re.match(r"^\d+_", d)
        ]
        next_num = 7
        if existing:
            nums = [int(m.group(1)) for d in existing if (m := re.match(r"^(\d+)_", d))]
            if nums:
                next_num = max(nums) + 1
        folder_name = safe_name if re.match(r"^\d+_", safe_name) else f"{next_num:02d}_{safe_name}"
        target_dir = os.path.join(BASE_DIR, folder_name)
        os.makedirs(target_dir, exist_ok=True)

        script_content = self.script_text.get("1.0", "end").strip()
        if not script_content:
            script_content = self.generator.generate_fallback(topic, self.era_var.get())["script"]
            self.script_text.delete("1.0", "end")
            self.script_text.insert("1.0", script_content)

        with open(os.path.join(target_dir, "narration.txt"), "w", encoding="utf-8") as f:
            f.write(script_content + "\n")

        meta_obj = {
            "topic": topic,
            "era": self.era_var.get().strip(),
            "title": self.title_var.get().strip(),
            "kicker": self.kicker_var.get().strip(),
            "summary": self.summary_var.get().strip(),
            "scene_prompts": self.prompts_text.get("1.0", "end").strip(),
            "youtube": self.yt_text.get("1.0", "end").strip(),
        }
        with open(os.path.join(target_dir, "short_details.json"), "w", encoding="utf-8") as f:
            json.dump(meta_obj, f, indent=2, ensure_ascii=False)

        self._refresh_projects(select_folder=folder_name)
        self._log(f"Saved narration.txt and short_details.json to {target_dir}")

    def _refresh_projects(self, select_folder: str | None = None):
        if not os.path.isdir(BASE_DIR):
            return
        folders = sorted(
            d for d in os.listdir(BASE_DIR)
            if os.path.isdir(os.path.join(BASE_DIR, d)) and d != "remotion-shorts"
        )
        self.proj_combo["values"] = folders
        if select_folder and select_folder in folders:
            self.proj_var.set(select_folder)
        elif folders and not self.proj_var.get():
            default_choice = "06_Apollo_11_Landing" if "06_Apollo_11_Landing" in folders else folders[-1]
            self.proj_var.set(default_choice)
        self._load_project_files()

    def _browse_project(self):
        chosen = filedialog.askdirectory(initialdir=BASE_DIR, title="Select Short Project Folder")
        if chosen:
            if os.path.dirname(chosen).lower() == BASE_DIR.lower():
                self.proj_var.set(os.path.basename(chosen))
            else:
                self.proj_var.set(chosen)
            self._load_project_files()

    def _project_path(self) -> str:
        val = self.proj_var.get().strip()
        if not val:
            return BASE_DIR
        return val if os.path.isabs(val) else os.path.join(BASE_DIR, val)

    def _load_project_files(self):
        p = self._project_path()
        txt_file = os.path.join(p, "narration.txt")
        self.script_text.delete("1.0", "end")
        if os.path.exists(txt_file):
            with open(txt_file, "r", encoding="utf-8") as f:
                self.script_text.insert("1.0", f.read())

        details_file = os.path.join(p, "short_details.json")
        if os.path.exists(details_file):
            try:
                with open(details_file, "r", encoding="utf-8") as f:
                    d = json.load(f)
                self._suppress_trace = True
                try:
                    if d.get("topic"):
                        self.topic_var.set(d["topic"])
                        self._last_topic_seen = d["topic"]
                    if d.get("era"):
                        self.era_var.set(d["era"])
                    if d.get("title"):
                        self.title_var.set(d["title"])
                    if d.get("kicker"):
                        self.kicker_var.set(d["kicker"])
                    if d.get("summary"):
                        self.summary_var.set(d["summary"])
                finally:
                    self._suppress_trace = False
                if d.get("scene_prompts"):
                    self.prompts_text.delete("1.0", "end")
                    self.prompts_text.insert("1.0", d["scene_prompts"])
                if d.get("youtube"):
                    self.yt_text.delete("1.0", "end")
                    self.yt_text.insert("1.0", d["youtube"])
            except Exception:
                pass

    def _save_script(self):
        p = self._project_path()
        os.makedirs(p, exist_ok=True)
        txt_file = os.path.join(p, "narration.txt")
        content = self.script_text.get("1.0", "end").strip() + "\n"
        with open(txt_file, "w", encoding="utf-8") as f:
            f.write(content)
        self._log(f"Saved script: {txt_file}")

    def _ensure_scene_pngs(self, project_dir: str):
        os.makedirs(project_dir, exist_ok=True)
        palette = ["0x1d3b6b", "0x2b4c59", "0x4a2c40"]
        for idx, hex_c in enumerate(palette, start=1):
            dst_f = os.path.join(project_dir, f"{idx}.png")
            if not os.path.exists(dst_f) or os.path.getsize(dst_f) == 0:
                subprocess.run(
                    ["ffmpeg", "-y", "-f", "lavfi", "-i", f"color=c={hex_c}:s=1080x1920:d=1", "-frames:v", "1", dst_f],
                    check=True,
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                )
                self._log(f"Created 1080x1920 scene {dst_f}")

    def _pick_or_build_scenes(self):
        p = self._project_path()
        os.makedirs(p, exist_ok=True)
        files = filedialog.askopenfilenames(
            initialdir=p,
            title="Select up to 3 images for 1.png, 2.png, 3.png (or Cancel to generate 1080x1920 scene cards)",
            filetypes=[("Images", "*.png *.jpg *.jpeg *.webp"), ("All files", "*.*")],
        )
        if files:
            for idx, src_f in enumerate(list(files)[:3], start=1):
                dst_f = os.path.join(p, f"{idx}.png")
                subprocess.run(
                    ["ffmpeg", "-y", "-i", src_f, "-vf", "scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920", dst_f],
                    check=True,
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                )
                self._log(f"Prepared 1080x1920 {dst_f} from {os.path.basename(src_f)}")
            return

        if messagebox.askyesno("Generate Scene PNGs", f"Generate/overwrite 1080x1920 scene PNGs (1.png - 3.png) in:\n{p}?"):
            palette = ["0x1d3b6b", "0x2b4c59", "0x4a2c40"]
            for idx, hex_c in enumerate(palette, start=1):
                dst_f = os.path.join(p, f"{idx}.png")
                subprocess.run(
                    ["ffmpeg", "-y", "-f", "lavfi", "-i", f"color=c={hex_c}:s=1080x1920:d=1", "-frames:v", "1", dst_f],
                    check=True,
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                )
                self._log(f"Created 1080x1920 scene {dst_f}")

    # ----- Free AI image generation (Pollinations, keyless) ---------------
    def _pollinations_url(self, prompt, seed):
        suffix = (", cinematic, highly detailed, dramatic lighting, volumetric light, "
                  "sharp focus, 9:16 vertical composition, no text, no watermark, no caption")
        full = (prompt or "").strip() + suffix
        q = urllib.parse.quote(full, safe="")
        params = urllib.parse.urlencode({
            "width": 1080,
            "height": 1920,
            "model": "flux",
            "enhance": "true",
            "nologo": "true",
            "seed": seed,
        })
        return f"https://image.pollinations.ai/prompt/{q}?{params}"

    def _step_generate_images(self):
        p = self._project_path()
        os.makedirs(p, exist_ok=True)
        prompts = self._parse_scene_prompts()
        topic = self.topic_var.get().strip()
        if not prompts:
            prompts = [topic, topic, topic]
        for idx in range(1, 4):
            prompt = prompts[idx - 1] if idx - 1 < len(prompts) else topic
            prompt = prompt or topic or "cinematic historical scene"
            dst = os.path.join(p, f"{idx}.png")
            tmp = os.path.join(p, f"_gen{idx}.img")
            self._log(f"Scene {idx}: generating image (Pollinations flux, free)...")
            self._log(f"  prompt: {prompt[:120]}")
            ok = False
            for attempt in range(1, 4):
                seed = random.randint(1, 10_000_000)
                try:
                    self._download(self._pollinations_url(prompt, seed), tmp)
                    if os.path.getsize(tmp) < 2048:
                        raise RuntimeError("empty / tiny response")
                    subprocess.run(
                        ["ffmpeg", "-y", "-i", tmp, "-vf",
                         "scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920",
                         dst],
                        check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                    )
                    self._log(f"  Saved {dst} ({os.path.getsize(dst) // 1024} KB)")
                    ok = True
                    break
                except urllib.error.HTTPError as e:
                    self._log(f"  attempt {attempt}/3 failed: HTTP {e.code} (free tier busy); retrying...")
                except Exception as e:
                    self._log(f"  attempt {attempt}/3 failed: {e}; retrying...")
                finally:
                    if os.path.exists(tmp):
                        try:
                            os.remove(tmp)
                        except OSError:
                            pass
            if not ok:
                self._log(f"  Scene {idx}: generation failed after 3 tries; keeping existing/placeholder.")
        # Guarantee 1.png-3.png exist so the pipeline never breaks.
        self._ensure_scene_pngs(p)
        self._log("AI image generation complete. Run TTS / Whisper / Render as usual.")

    def _exec(self, cmd, cwd=None):
        self._log("> " + " ".join(cmd))
        env = os.environ.copy()
        env["HF_HUB_DISABLE_SYMLINKS_WARNING"] = "1"
        env["PYTHONUTF8"] = "1"
        env["PYTHONIOENCODING"] = "utf-8"
        proc = subprocess.Popen(
            cmd,
            cwd=cwd,
            env=env,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            encoding="utf-8",
            errors="replace",
        )
        for line in proc.stdout:
            self._log(line.rstrip())
        rc = proc.wait()
        if rc != 0:
            raise RuntimeError(f"Command failed with exit code {rc}")

    def _step_tts(self):
        p = self._project_path()
        os.makedirs(p, exist_ok=True)
        txt_file = os.path.join(p, "narration.txt")
        wav_file = os.path.join(p, "narration.wav")
        content = self.script_text.get("1.0", "end").strip()
        if not content:
            raise RuntimeError("Narration text is empty.")
        with open(txt_file, "w", encoding="utf-8") as f:
            f.write(content + "\n")

        npx_cmd = "npx.cmd" if os.name == "nt" else "npx"
        self._exec([npx_cmd, "-y", "hyperframes", "tts", "--text-file", txt_file, "--voice", "af_heart", "--output", wav_file], cwd=p)
        if not os.path.exists(wav_file):
            raise RuntimeError("TTS finished without producing narration.wav")
        self._log(f"Generated audio: {wav_file}")

    def _step_whisper(self):
        p = self._project_path()
        wav_file = os.path.join(p, "narration.wav")
        cues_file = os.path.join(p, "captions.json")
        if not os.path.exists(wav_file):
            raise RuntimeError(f"Missing {wav_file}. Run TTS first.")
        if not os.path.exists(WHISPER_SCRIPT):
            raise RuntimeError(f"Missing {WHISPER_SCRIPT}")
        self._exec([sys.executable, WHISPER_SCRIPT, wav_file, cues_file], cwd=BASE_DIR)
        self._log(f"Generated captions: {cues_file}")

    # ----- B-roll (Pexels) ------------------------------------------------
    _BROLL_STOPWORDS = {
        "vertical", "dramatic", "archival", "photograph", "photo", "style",
        "scene", "historical", "history", "clean", "dark", "lower", "upper",
        "margin", "margins", "caption", "captions", "title", "text", "overlay",
        "composition", "period", "detail", "details", "area", "zone", "zones",
        "with", "showing", "depicting", "capturing", "toward", "towards",
        "cinematic", "shot", "image", "format", "aspect", "ratio", "space",
        "negative", "frame", "footage", "stock", "high", "quality", "resolution",
        "render", "rendered", "closeup", "close", "wide", "angle", "view",
    }

    def _parse_scene_prompts(self):
        raw = self.prompts_text.get("1.0", "end").strip()
        if not raw:
            return []
        blocks = [b.strip() for b in re.split(r"\n\s*\n", raw) if b.strip()]
        prompts = []
        for b in blocks:
            m = re.match(r"^Scene\s*\d+\s*\([^)]*\)\s*:\s*(.*)$", b, flags=re.DOTALL | re.IGNORECASE)
            prompts.append((m.group(1) if m else b).strip())
        return prompts[:3]

    def _broll_query_from_prompt(self, prompt, fallback):
        text = re.sub(r"[^a-zA-Z0-9 ]", " ", prompt or "")
        words = [w for w in text.split() if len(w) > 3]
        kw = [w for w in words if w.lower() not in self._BROLL_STOPWORDS]
        q = " ".join(kw[:4]).strip()
        return q or (fallback or "history").strip() or "history"

    def _pexels_search_video(self, query, api_key):
        url = "https://api.pexels.com/videos/search?" + urllib.parse.urlencode({
            "query": query,
            "orientation": "portrait",
            "size": "medium",
            "per_page": 8,
        })
        req = urllib.request.Request(url, headers={"Authorization": api_key})
        with urllib.request.urlopen(req, timeout=30) as resp:
            data = json.loads(resp.read().decode("utf-8", errors="replace"))
        for vid in (data.get("videos") or []):
            files = [
                f for f in (vid.get("video_files") or [])
                if (f.get("height") or 0) > (f.get("width") or 0) and f.get("link")
            ]
            if not files:
                continue
            # Prefer the portrait rendition closest to 1080 wide (our canvas).
            files.sort(key=lambda f: abs((f.get("width") or 0) - 1080))
            return files[0].get("link")
        return None

    def _download(self, url, dst):
        req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
        with urllib.request.urlopen(req, timeout=180) as resp, open(dst, "wb") as f:
            shutil.copyfileobj(resp, f)

    def _step_broll(self):
        key = self.pexels_key_var.get().strip()
        if not key:
            raise RuntimeError("Enter your free Pexels API key (get one at pexels.com/api).")
        p = self._project_path()
        os.makedirs(p, exist_ok=True)
        topic = self.topic_var.get().strip()
        prompts = self._parse_scene_prompts()
        if not prompts:
            prompts = [topic, topic, topic]
        got = 0
        for idx in range(1, 4):
            prompt = prompts[idx - 1] if idx - 1 < len(prompts) else topic
            query = self._broll_query_from_prompt(prompt, topic)
            self._log(f"B-roll scene {idx}: searching Pexels for '{query}'...")
            try:
                link = self._pexels_search_video(query, key)
                if not link and topic:
                    self._log(f"  No match for '{query}'; retrying with topic '{topic}'.")
                    link = self._pexels_search_video(topic, key)
                if not link:
                    self._log(f"  No Pexels clip found for scene {idx}; it will use the AI still.")
                    continue
                dst = os.path.join(p, f"broll{idx}.mp4")
                self._download(link, dst)
                got += 1
                self._log(f"  Saved {dst} ({os.path.getsize(dst) // 1024} KB)")
            except urllib.error.HTTPError as e:
                detail = "check your API key" if e.code in (401, 403) else f"HTTP {e.code}"
                self._log(f"  B-roll fetch failed for scene {idx}: {detail}")
            except Exception as e:
                self._log(f"  B-roll fetch failed for scene {idx}: {e}")
        self._log(f"B-roll fetch complete ({got}/3 clips). Tick 'Use b-roll in render' and render.")

    def _stage_and_update_root(self):
        p = self._project_path()
        os.makedirs(PUB_DIR, exist_ok=True)
        os.makedirs(SRC_DIR, exist_ok=True)

        wav_src = os.path.join(p, "narration.wav")
        if not os.path.exists(wav_src):
            raise RuntimeError(f"No narration.wav found in {p}. Run TTS first.")

        wav_dst = os.path.join(PUB_DIR, "narration.wav")
        wav_tmp = os.path.join(PUB_DIR, "narration_norm.wav")
        self._exec(["ffmpeg", "-y", "-i", wav_src, "-ar", "44100", "-ac", "2", "-c:a", "pcm_s16le", wav_tmp], cwd=REMO_DIR)
        shutil.move(wav_tmp, wav_dst)
        self._log(f"Staged normalized audio: {wav_dst}")

        self._ensure_scene_pngs(p)
        for idx in (1, 2, 3):
            img_name = f"{idx}.png"
            s_img = os.path.join(p, img_name)
            d_img = os.path.join(PUB_DIR, img_name)
            shutil.copy2(s_img, d_img)
            os.utime(d_img, (os.path.getmtime(s_img), os.path.getmtime(s_img)))
            self._log(f"Staged {img_name} -> {d_img}")

        # Optional per-scene b-roll clips (only when opted in and present).
        broll_prop = [None, None, None]
        if self.use_broll_var.get():
            for idx in (1, 2, 3):
                clip_src = os.path.join(p, f"broll{idx}.mp4")
                if os.path.exists(clip_src) and os.path.getsize(clip_src) > 0:
                    clip_name = f"broll{idx}.mp4"
                    clip_dst = os.path.join(PUB_DIR, clip_name)
                    shutil.copy2(clip_src, clip_dst)
                    broll_prop[idx - 1] = clip_name
                    self._log(f"Staged b-roll {clip_name} -> {clip_dst}")
                else:
                    self._log(f"No broll{idx}.mp4 found; scene {idx} uses the AI still.")
        else:
            # Clear any stale clips from a previous opted-in render.
            for idx in (1, 2, 3):
                stale = os.path.join(PUB_DIR, f"broll{idx}.mp4")
                if os.path.exists(stale):
                    os.remove(stale)

        cues_src = os.path.join(p, "captions.json")
        cues_dst = os.path.join(SRC_DIR, "captions.json")
        if os.path.exists(cues_src):
            shutil.copy2(cues_src, cues_dst)
        elif not os.path.exists(cues_dst):
            with open(cues_dst, "w", encoding="utf-8") as f:
                json.dump([], f)

        audio_dur = 45.0
        with wave.open(wav_dst, "rb") as w:
            sr = w.getframerate()
            frames = w.getnframes()
            if sr > 0 and frames > 0:
                audio_dur = round(frames / sr, 2)

        total_frames = int(math.ceil((audio_dur + 4.0) * 30))
        broll_escaped = json.dumps(broll_prop)
        title_escaped = json.dumps(self.title_var.get().strip() or "History Short")
        kicker_escaped = json.dumps(self.kicker_var.get().strip() or "History Archive")
        summary_escaped = json.dumps(self.summary_var.get().strip() or "Historical timeline and archive.")

        root_tsx = f'''import React from "react";
import {{ Composition }} from "remotion";
import {{ HistoryShort, HistoryShortProps }} from "./HistoryShort";
import captions from "./captions.json";

const defaultProps: HistoryShortProps = {{
  title: {title_escaped},
  kicker: {kicker_escaped},
  endHeading: {title_escaped},
  endSummary: {summary_escaped},
  audioFile: "narration.wav",
  scenes: ["1.png", "2.png", "3.png"],
  broll: {broll_escaped},
  cues: captions,
}};

export const RemotionRoot: React.FC = () => {{
  return (
    <Composition
      id="HistoryShort"
      component={{HistoryShort}}
      durationInFrames={{{total_frames}}}
      fps={{30}}
      width={{1080}}
      height={{1920}}
      defaultProps={{defaultProps}}
    />
  );
}};
'''
        with open(os.path.join(SRC_DIR, "Root.tsx"), "w", encoding="utf-8") as f:
            f.write(root_tsx)
        self._log(f"Updated Root.tsx (durationInFrames={total_frames})")

    def _step_render(self):
        self._stage_and_update_root()
        out_rel = self.out_var.get().strip() or r"out\short_output.mp4"
        out_abs = out_rel if os.path.isabs(out_rel) else os.path.join(REMO_DIR, out_rel)
        os.makedirs(os.path.dirname(out_abs), exist_ok=True)
        npx_cmd = "npx.cmd" if os.name == "nt" else "npx"
        self._exec([npx_cmd, "remotion", "render", "HistoryShort", out_abs, "--bundle-cache=false"], cwd=REMO_DIR)
        self._log(f"Rendered video: {out_abs}")

    def _step_all(self):
        self._step_generate_images()
        self._step_tts()
        self._step_whisper()
        self._step_render()


if __name__ == "__main__":
    app_root = tk.Tk()
    ShortsStudioGUI(app_root)
    app_root.mainloop()