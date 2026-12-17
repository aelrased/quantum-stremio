package com.quantum.discover;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.res.ColorStateList;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.InputType;
import android.util.LruCache;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputMethodManager;
import android.widget.BaseAdapter;
import android.widget.Button;
import android.widget.CheckBox;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ListView;
import android.widget.ProgressBar;
import android.widget.RadioButton;
import android.widget.RadioGroup;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.Serializable;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Quantum Discover: a small native companion for a Quantum instance.
 *
 * It searches Cinemeta for films and series and the Quantum file index for releases, then hands
 * the result to Stremio or the browser. The install link is the user's own Quantum addon URL;
 * nothing is stored on a server.
 */
public class MainActivity extends Activity {
    private static final String PREFS = "quantum-discover";
    private static final String DEFAULT_BASE = "https://qntm.sh";
    private static final String CINEMETA = "https://v3-cinemeta.strem.io";

    private static final int BG = Color.rgb(10, 12, 16);
    private static final int CARD = Color.rgb(20, 24, 32);
    private static final int LINE = Color.rgb(48, 56, 70);
    private static final int TEXT = Color.rgb(232, 237, 245);
    private static final int MUTED = Color.rgb(150, 160, 176);
    private static final int ACCENT = Color.rgb(124, 196, 255);
    private static final int WARN = Color.rgb(255, 184, 108);

    private final ExecutorService pool = Executors.newFixedThreadPool(4);
    private final Handler main = new Handler(Looper.getMainLooper());
    private final LruCache<String, Bitmap> images = new LruCache<>(64);

    private SharedPreferences prefs;
    private String baseUrl = DEFAULT_BASE;
    private String installLink = "";
    private boolean adultConfirmed = false;
    private boolean filesMode = false;
    private boolean adjustingAdult = false;

    private EditText searchInput;
    private EditText baseInput;
    private EditText installInput;
    private CheckBox adultBox;
    private RadioButton mediaRadio;
    private RadioButton filesRadio;
    private Button searchButton;
    private TextView statusView;
    private TextView emptyView;
    private ProgressBar progressBar;
    private int searchSeq = 0;
    private LinearLayout setupPanel;
    private ResultAdapter adapter;
    private ListView listView;
    private List<Result> results = new ArrayList<>();

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().setStatusBarColor(BG);
        getWindow().setNavigationBarColor(BG);
        prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        baseUrl = prefs.getString("base", DEFAULT_BASE);
        installLink = prefs.getString("install", "");
        adultConfirmed = prefs.getBoolean("adult-confirmed", false);
        setContentView(buildUi());
        if (state != null) {
            restoreUi(state);
        } else {
            // Start with something useful instead of an empty screen.
            search();
        }
    }

    private void restoreUi(Bundle state) {
        String query = state.getString("query", "");
        searchInput.setText(query);
        boolean files = state.getBoolean("files", false);
        filesMode = files;
        if (files) filesRadio.setChecked(true);
        else mediaRadio.setChecked(true);
        adultBox.setChecked(state.getBoolean("adult", false));
        boolean searched = state.getBoolean("searched", false);
        @SuppressWarnings("deprecation")
        Serializable saved = state.getSerializable("results");
        if (searched && saved instanceof ArrayList<?>) {
            @SuppressWarnings("unchecked")
            ArrayList<Result> restored = (ArrayList<Result>) saved;
            results = restored;
        }
        if (searched && !results.isEmpty()) {
            render(new ArrayList<>(results), query, filesMode, adultBox.isChecked());
        } else if (searched) {
            render(new ArrayList<>(), query, filesMode, adultBox.isChecked());
        } else {
            search();
        }
        int index = state.getInt("scrollIndex", 0);
        int top = state.getInt("scrollTop", 0);
        listView.post(() -> listView.setSelectionFromTop(index, top));
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        outState.putString("query", searchInput == null ? "" : searchInput.getText().toString());
        outState.putBoolean("files", filesMode);
        outState.putBoolean("adult", adultBox != null && adultBox.isChecked());
        String status = statusView == null ? "" : statusView.getText().toString();
        boolean hasResults = !status.startsWith("Ready")
                && !status.startsWith("Searching")
                && !status.startsWith("Could not");
        outState.putBoolean("searched", hasResults);
        if (hasResults) {
            outState.putSerializable("results", new ArrayList<>(results));
        }
        if (listView != null && listView.getChildCount() > 0) {
            outState.putInt("scrollIndex", listView.getFirstVisiblePosition());
            outState.putInt("scrollTop", listView.getChildAt(0).getTop());
        }
    }

    @Override
    protected void onDestroy() {
        pool.shutdownNow();
        super.onDestroy();
    }

    private int dp(float value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    private TextView text(String value, float size, int color, boolean bold) {
        TextView view = new TextView(this);
        view.setText(value);
        view.setTextSize(size);
        view.setTextColor(color);
        if (bold) view.setTypeface(Typeface.DEFAULT_BOLD);
        view.setLineSpacing(0, 1.08f);
        return view;
    }

    private GradientDrawable rounded(int color, int radius, int strokeColor) {
        GradientDrawable drawable = new GradientDrawable();
        drawable.setColor(color);
        drawable.setCornerRadius(dp(radius));
        if (strokeColor != 0) drawable.setStroke(dp(1), strokeColor);
        return drawable;
    }

    private int gutterPx() {
        int widthDp = getResources().getConfiguration().screenWidthDp;
        return dp(widthDp >= 720 ? Math.min(48, Math.max(16, (widthDp - 640) / 2)) : 16);
    }

    private EditText input(String hint) {
        EditText input = new EditText(this);
        input.setHint(hint);
        input.setHintTextColor(MUTED);
        input.setTextColor(TEXT);
        input.setTextSize(15);
        input.setSingleLine(true);
        input.setGravity(Gravity.CENTER_VERTICAL);
        input.setPadding(dp(12), 0, dp(12), 0);
        input.setMinHeight(dp(48));
        input.setBackground(rounded(CARD, 12, LINE));
        return input;
    }

    private Button button(String label, boolean primary) {
        Button button = new Button(this);
        button.setText(label);
        button.setAllCaps(false);
        button.setTextSize(14);
        button.setTextColor(primary ? BG : TEXT);
        button.setTypeface(Typeface.DEFAULT_BOLD);
        button.setMinHeight(dp(48));
        button.setPadding(dp(16), 0, dp(16), 0);
        button.setBackground(rounded(primary ? ACCENT : CARD, 12, primary ? 0 : LINE));
        return button;
    }

    private View buildUi() {
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(BG);
        int gutter = gutterPx();
        root.setPadding(gutter, dp(12), gutter, dp(10));
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            root.setOnApplyWindowInsetsListener((view, insets) -> {
                android.graphics.Insets bars = insets.getInsets(WindowInsets.Type.systemBars());
                int side = gutterPx();
                view.setPadding(side, bars.top + dp(12), side, bars.bottom + dp(10));
                return insets;
            });
        } else {
            root.setFitsSystemWindows(true);
        }

        LinearLayout titleRow = new LinearLayout(this);
        titleRow.setOrientation(LinearLayout.HORIZONTAL);
        titleRow.setGravity(Gravity.CENTER_VERTICAL);
        TextView title = text("Quantum", 27, TEXT, true);
        titleRow.addView(title, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        Button settings = button("Setup", false);
        settings.setOnClickListener((v) -> toggleSetup());
        titleRow.addView(settings, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(48)));
        root.addView(titleRow);
        TextView subtitle = text("Find films, series, files and 18+ content.", 13, MUTED, false);
        subtitle.setPadding(0, dp(1), 0, dp(10));
        root.addView(subtitle);

        LinearLayout searchRow = new LinearLayout(this);
        searchRow.setOrientation(LinearLayout.HORIZONTAL);
        searchRow.setGravity(Gravity.CENTER_VERTICAL);
        searchInput = input("Title, performer, studio or filename");
        searchInput.setImeOptions(EditorInfo.IME_ACTION_SEARCH);
        searchInput.setOnEditorActionListener((v, action, event) -> {
            if (action == EditorInfo.IME_ACTION_SEARCH) {
                search();
                return true;
            }
            return false;
        });
        searchRow.addView(searchInput, new LinearLayout.LayoutParams(0, dp(48), 1));
        searchButton = button("Search", true);
        searchButton.setOnClickListener((v) -> search());
        LinearLayout.LayoutParams searchButtonParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, dp(48));
        searchButtonParams.leftMargin = dp(8);
        searchRow.addView(searchButton, searchButtonParams);
        root.addView(searchRow);

        LinearLayout modeRow = new LinearLayout(this);
        modeRow.setOrientation(LinearLayout.HORIZONTAL);
        modeRow.setGravity(Gravity.CENTER_VERTICAL);
        modeRow.setPadding(0, dp(4), 0, dp(2));
        RadioGroup modes = new RadioGroup(this);
        modes.setOrientation(LinearLayout.HORIZONTAL);
        mediaRadio = new RadioButton(this);
        mediaRadio.setText("Movies & TV");
        mediaRadio.setTextColor(TEXT);
        mediaRadio.setTextSize(13);
        mediaRadio.setId(View.generateViewId());
        mediaRadio.setChecked(true);
        filesRadio = new RadioButton(this);
        filesRadio.setText("Files");
        filesRadio.setTextColor(TEXT);
        filesRadio.setTextSize(13);
        filesRadio.setId(View.generateViewId());
        modes.addView(mediaRadio);
        modes.addView(filesRadio);
        modes.setOnCheckedChangeListener((group, checked) -> {
            filesMode = checked == filesRadio.getId();
            searchInput.setHint(filesMode ? "Release name, performer, studio or filename" : "Film or series title");
        });
        modeRow.addView(modes, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));

        adultBox = new CheckBox(this);
        adultBox.setText("18+");
        adultBox.setTextColor(WARN);
        adultBox.setTextSize(13);
        adultBox.setButtonTintList(ColorStateList.valueOf(WARN));
        adultBox.setMinHeight(dp(48));
        adultBox.setOnCheckedChangeListener((button, checked) -> {
            if (adjustingAdult) return;
            if (checked && !adultConfirmed) {
                adjustingAdult = true;
                adultBox.setChecked(false);
                adjustingAdult = false;
                confirmAdult();
            } else if (checked) {
                adultConfirmed = true;
                prefs.edit().putBoolean("adult-confirmed", true).apply();
            }
        });
        modeRow.addView(adultBox);
        root.addView(modeRow);

        setupPanel = buildSetup();
        setupPanel.setVisibility(View.GONE);
        root.addView(setupPanel);

        LinearLayout statusRow = new LinearLayout(this);
        statusRow.setOrientation(LinearLayout.HORIZONTAL);
        statusRow.setGravity(Gravity.CENTER_VERTICAL);
        statusRow.setPadding(0, dp(5), 0, dp(5));
        statusView = text("Ready", 12, MUTED, false);
        statusView.setPadding(0, 0, dp(8), 0);
        statusRow.addView(statusView, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        progressBar = new ProgressBar(this, null, android.R.attr.progressBarStyleSmall);
        progressBar.setIndeterminateTintList(ColorStateList.valueOf(ACCENT));
        progressBar.setVisibility(View.GONE);
        statusRow.addView(progressBar, new LinearLayout.LayoutParams(dp(18), dp(18)));
        root.addView(statusRow);

        FrameLayout content = new FrameLayout(this);
        listView = new ListView(this);
        listView.setDivider(null);
        listView.setDividerHeight(0);
        listView.setSelector(android.R.color.transparent);
        listView.setBackgroundColor(BG);
        listView.setPadding(0, 0, 0, 0);
        listView.setClipToPadding(false);
        adapter = new ResultAdapter();
        listView.setAdapter(adapter);
        listView.setOnItemClickListener((parent, view, position, id) -> openResult(results.get(position)));
        listView.setOnItemLongClickListener((parent, view, position, id) -> {
            copy(results.get(position).title);
            return true;
        });
        content.addView(listView, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        emptyView = text("Search for a title, a studio, a performer or a file name.", 13, MUTED, false);
        emptyView.setGravity(Gravity.CENTER);
        emptyView.setPadding(dp(24), dp(30), dp(24), dp(30));
        emptyView.setVisibility(View.GONE);
        content.addView(emptyView, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        listView.setEmptyView(emptyView);
        root.addView(content, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1));

        LinearLayout footer = new LinearLayout(this);
        footer.setOrientation(LinearLayout.HORIZONTAL);
        footer.setPadding(0, dp(8), 0, 0);
        Button configure = button("Configure", false);
        configure.setOnClickListener((v) -> openUrl(baseUrl + "/configure"));
        Button install = button("Install in Stremio", false);
        install.setOnClickListener((v) -> installInStremio());
        LinearLayout.LayoutParams footerButton = new LinearLayout.LayoutParams(0, dp(48), 1);
        footer.addView(configure, footerButton);
        LinearLayout.LayoutParams installParams = new LinearLayout.LayoutParams(0, dp(48), 1);
        installParams.leftMargin = dp(8);
        footer.addView(install, installParams);
        root.addView(footer);

        return root;
    }

    private LinearLayout buildSetup() {
        LinearLayout panel = new LinearLayout(this);
        panel.setOrientation(LinearLayout.VERTICAL);
        panel.setBackground(rounded(CARD, 16, LINE));
        panel.setPadding(dp(14), dp(12), dp(14), dp(12));
        panel.setVisibility(View.GONE);
        LinearLayout.LayoutParams panelParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        panelParams.bottomMargin = dp(8);
        panel.setLayoutParams(panelParams);

        panel.addView(text("Server", 12, MUTED, true));
        baseInput = input("https://qntm.sh");
        baseInput.setText(baseUrl);
        baseInput.setInputType(InputType.TYPE_TEXT_VARIATION_URI);
        panel.addView(baseInput);

        panel.addView(text("Your Quantum install link (optional)", 12, MUTED, true));
        installInput = input("https://qntm.sh/…/manifest.json");
        installInput.setText(installLink);
        installInput.setInputType(InputType.TYPE_TEXT_VARIATION_URI);
        panel.addView(installInput);

        LinearLayout actions = new LinearLayout(this);
        actions.setOrientation(LinearLayout.HORIZONTAL);
        actions.setPadding(0, dp(8), 0, 0);
        Button save = button("Save", true);
        save.setOnClickListener((v) -> saveSettings());
        Button configure = button("Configure on web", false);
        configure.setOnClickListener((v) -> openUrl(normalizeBase(baseInput.getText().toString()) + "/configure"));
        LinearLayout.LayoutParams half = new LinearLayout.LayoutParams(0, dp(48), 1);
        actions.addView(save, half);
        LinearLayout.LayoutParams half2 = new LinearLayout.LayoutParams(0, dp(48), 1);
        half2.leftMargin = dp(8);
        actions.addView(configure, half2);
        panel.addView(actions);
        return panel;
    }

    private void toggleSetup() {
        if (setupPanel.getVisibility() == View.VISIBLE) {
            setupPanel.setVisibility(View.GONE);
        } else {
            setupPanel.setVisibility(View.VISIBLE);
            baseInput.setText(baseUrl);
            installInput.setText(installLink);
            hideKeyboard();
        }
    }

    private void hideKeyboard() {
        View focus = getCurrentFocus();
        if (focus == null) return;
        InputMethodManager manager = (InputMethodManager) getSystemService(Context.INPUT_METHOD_SERVICE);
        manager.hideSoftInputFromWindow(focus.getWindowToken(), 0);
    }

    private void saveSettings() {
        baseUrl = normalizeBase(baseInput.getText().toString());
        installLink = installInput.getText().toString().trim();
        baseInput.setText(baseUrl);
        prefs.edit().putString("base", baseUrl).putString("install", installLink).apply();
        setupPanel.setVisibility(View.GONE);
        toast("Saved " + baseUrl);
    }

    private String normalizeBase(String raw) {
        String value = raw == null ? "" : raw.trim();
        if (value.isEmpty()) value = DEFAULT_BASE;
        if (!value.startsWith("http://") && !value.startsWith("https://")) value = "https://" + value;
        while (value.endsWith("/")) value = value.substring(0, value.length() - 1);
        if (value.endsWith("/manifest.json")) value = value.substring(0, value.length() - "/manifest.json".length());
        return value;
    }

    private String encode(String value) {
        try {
            return URLEncoder.encode(value, StandardCharsets.UTF_8.name()).replace("+", "%20");
        } catch (Exception ignored) {
            return value;
        }
    }

    private void confirmAdult() {
        new AlertDialog.Builder(this)
                .setTitle("18+ content")
                .setMessage("This switches the file search to the adult index. Only continue if you are 18 or older and it is legal where you live.")
                .setNegativeButton("Cancel", (dialog, which) -> adultBox.setChecked(false))
                .setPositiveButton("I am 18+", (dialog, which) -> {
                    adultConfirmed = true;
                    prefs.edit().putBoolean("adult-confirmed", true).apply();
                    adjustingAdult = true;
                    adultBox.setChecked(true);
                    adjustingAdult = false;
                })
                .show();
    }

    private void search() {
        String query = searchInput.getText().toString().trim();
        boolean files = filesMode;
        boolean adult = adultBox.isChecked();
        final int seq = ++searchSeq;
        hideKeyboard();
        setLoading(true);
        pool.execute(() -> {
            try {
                List<Result> found = files ? searchFiles(query, adult) : searchMedia(query);
                main.post(() -> {
                    if (seq != searchSeq) return;
                    render(found, query, files, adult);
                });
            } catch (Exception error) {
                main.post(() -> {
                    if (seq != searchSeq) return;
                    setLoading(false);
                    statusView.setText("Could not search: " + shortError(error));
                    toast("Search failed");
                });
            }
        });
    }

    private List<Result> searchMedia(String query) throws Exception {
        List<Result> out = new ArrayList<>();
        if (query.isEmpty()) {
            out.addAll(cinemeta("movie", "top", ""));
            out.addAll(cinemeta("series", "top", ""));
        } else {
            out.addAll(cinemeta("movie", "top", query));
            out.addAll(cinemeta("series", "top", query));
        }
        return out;
    }

    private List<Result> cinemeta(String type, String catalog, String query) throws Exception {
        String path = CINEMETA + "/catalog/" + type + "/" + catalog
                + (query.isEmpty() ? "" : "/search=" + encode(query)) + ".json";
        JSONObject body = new JSONObject(get(path));
        JSONArray metas = body.optJSONArray("metas");
        List<Result> out = new ArrayList<>();
        if (metas == null) return out;
        for (int i = 0; i < metas.length(); i++) {
            JSONObject meta = metas.optJSONObject(i);
            if (meta == null) continue;
            String id = meta.optString("id", "");
            String name = meta.optString("name", "");
            if (id.isEmpty() || name.isEmpty()) continue;
            String kind = meta.optString("type", type);
            String year = meta.optString("releaseInfo", "");
            String poster = meta.optString("poster", "");
            String subtitle = (year.isEmpty() ? "" : year + " · ") + kind;
            out.add(new Result(name, subtitle, poster, kind, id, null, false, false));
        }
        return out;
    }

    private String configSegment() {
        String link = installLink == null ? "" : installLink.trim();
        if (link.isEmpty()) return "";
        if (!link.startsWith("http://") && !link.startsWith("https://") && !link.startsWith("stremio://")) {
            link = "https://" + link;
        }
        if (link.startsWith("stremio://")) link = "https://" + link.substring("stremio://".length());
        try {
            String path = new URL(link).getPath();
            if (path.endsWith("/manifest.json")) path = path.substring(0, path.length() - "/manifest.json".length());
            while (path.endsWith("/")) path = path.substring(0, path.length() - 1);
            String[] parts = path.split("/");
            if (parts.length == 0) return "";
            String segment = parts[parts.length - 1];
            return segment.matches("[A-Za-z0-9_.-]{1,16000}") ? segment : "";
        } catch (Exception ignored) {
            return "";
        }
    }

    private List<Result> searchFiles(String query, boolean adult) throws Exception {
        String cfg = configSegment();
        String path = baseUrl + "/api/files?limit=60&page=1&nsfw=" + (adult ? "1" : "0")
                + (query.isEmpty() ? "" : "&q=" + encode(query))
                + (cfg.isEmpty() ? "" : "&cfg=" + encode(cfg));
        JSONObject body = new JSONObject(get(path));
        JSONArray rows = body.optJSONArray("results");
        List<Result> out = new ArrayList<>();
        if (rows == null) return out;
        java.util.Map<String, Integer> positions = new java.util.HashMap<>();
        for (int i = 0; i < rows.length(); i++) {
            JSONObject row = rows.optJSONObject(i);
            if (row == null) continue;
            String title = row.optString("title", "");
            if (title.isEmpty()) continue;
            String key = title.toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9]+", "");
            String play = row.optString("play", "");
            String poster = row.optString("poster", "");
            String quality = row.optString("quality", "");
            String hoster = row.optString("hosterLabel", row.optString("hoster", ""));
            String source = row.optString("source", "");
            boolean isAdult = row.optBoolean("adult", false);
            boolean playable = row.optBoolean("playable", true);
            String login = row.optString("login", "");
            JSONArray unlockerArray = row.optJSONArray("unlockers");
            List<String> unlockers = new ArrayList<>();
            if (unlockerArray != null) {
                for (int u = 0; u < unlockerArray.length(); u++) {
                    String value = unlockerArray.optString(u, "");
                    if (!value.isEmpty()) unlockers.add(value);
                }
            }
            StringBuilder subtitle = new StringBuilder();
            if (!quality.isEmpty()) subtitle.append(quality);
            if (!source.isEmpty()) {
                if (subtitle.length() > 0) subtitle.append(" · ");
                subtitle.append(source);
            }
            if (!hoster.isEmpty()) {
                if (subtitle.length() > 0) subtitle.append(" · ");
                subtitle.append(hoster);
            }
            String action;
            if (!playable) {
                if (subtitle.length() > 0) subtitle.append(" · ");
                subtitle.append("needs debrid");
                action = "Configure debrid";
            } else if (!unlockers.isEmpty()) {
                if (subtitle.length() > 0) subtitle.append(" · ");
                subtitle.append("via ").append(String.join("+", unlockers));
                action = "Stream via " + String.join("+", unlockers);
            } else if (!login.isEmpty()) {
                if (subtitle.length() > 0) subtitle.append(" · ");
                subtitle.append("via ").append(login);
                action = "Open with " + login;
            } else {
                action = "Open file";
            }
            if (isAdult) {
                if (subtitle.length() > 0) subtitle.append(" · ");
                subtitle.append("18+");
            }
            Result result = new Result(title, subtitle.toString(), poster, null, null, play, true, isAdult, action, playable);
            Integer existing = key.isEmpty() ? null : positions.get(key);
            if (existing != null) {
                // Prefer the mirror the visitor can actually open; same release on K2S may be
                // playable while the FileJoker copy needs a provider they do not have.
                if (!out.get(existing).playable && playable) out.set(existing, result);
                continue;
            }
            if (!key.isEmpty()) positions.put(key, out.size());
            out.add(result);
        }
        return out;
    }

    private String get(String url) throws Exception {
        HttpURLConnection connection = (HttpURLConnection) new URL(url).openConnection();
        connection.setConnectTimeout(15_000);
        connection.setReadTimeout(25_000);
        connection.setRequestProperty("accept", "application/json");
        connection.setRequestProperty("user-agent", "QuantumDiscover/1.0 (Android)");
        int status = connection.getResponseCode();
        InputStream stream = status >= 400 ? connection.getErrorStream() : connection.getInputStream();
        StringBuilder body = new StringBuilder();
        if (stream != null) {
            try (BufferedReader reader = new BufferedReader(
                    new InputStreamReader(stream, StandardCharsets.UTF_8))) {
                char[] buffer = new char[8192];
                int count;
                while ((count = reader.read(buffer)) > 0) body.append(buffer, 0, count);
            }
        }
        connection.disconnect();
        if (status >= 400) throw new Exception("HTTP " + status);
        return body.toString();
    }

    private void render(List<Result> found, String query, boolean files, boolean adult) {
        results = found;
        adapter.notifyDataSetChanged();
        setLoading(false);
        String label;
        if (files) {
            label = found.size() + (found.size() == 1 ? " file" : " files") + (adult ? " · 18+ index" : "");
            if (query.isEmpty()) label = "Newest " + label;
        } else {
            label = found.size() + (found.size() == 1 ? " title" : " titles");
            if (query.isEmpty()) label = "Trending " + label;
        }
        statusView.setText(label + " · " + (baseUrl.replace("https://", "").replace("http://", "")));
        if (found.isEmpty() && !query.isEmpty()) {
            emptyView.setText("No results for \"" + query + "\".");
        } else {
            emptyView.setText("Search for a title, a studio, a performer or a file name.");
        }
    }

    private void setLoading(boolean loading) {
        searchButton.setEnabled(!loading);
        searchButton.setText(loading ? "…" : "Search");
        if (progressBar != null) progressBar.setVisibility(loading ? View.VISIBLE : View.GONE);
        if (loading) statusView.setText(filesMode ? "Searching the index…" : "Searching Cinemeta…");
    }

    private void openResult(Result result) {
        if (result.file) {
            if (!result.playable) {
                openUrl(baseUrl + "/configure");
                return;
            }
            if (result.play == null || result.play.isEmpty()) {
                toast("No play link for this result");
                return;
            }
            openUrl(result.play);
            return;
        }
        String type = result.type == null || result.type.isEmpty() ? "movie" : result.type;
        String detail = "stremio:///detail/" + type + "/" + result.id;
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(detail)));
        } catch (Exception error) {
            openUrl("https://web.stremio.com/#/detail/" + type + "/" + result.id);
        }
    }

    private void installInStremio() {
        String link = installLink == null ? "" : installLink.trim();
        if (link.isEmpty()) {
            String manifest = baseUrl + "/manifest.json";
            link = manifest;
        }
        if (link.startsWith("http://") || link.startsWith("https://")) {
            link = "stremio://" + link.replaceFirst("^https?://", "");
        }
        if (!link.startsWith("stremio://")) {
            toast("Paste a valid install link in Setup");
            return;
        }
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(link)));
        } catch (Exception error) {
            toast("Stremio is not installed");
        }
    }

    private void openUrl(String url) {
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)));
        } catch (Exception error) {
            toast("No app can open this link");
        }
    }

    private void copy(String value) {
        ClipboardManager clipboard = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
        clipboard.setPrimaryClip(ClipData.newPlainText("Quantum", value));
        toast("Copied");
    }

    private void toast(String message) {
        Toast.makeText(this, message, Toast.LENGTH_SHORT).show();
    }

    private String shortError(Exception error) {
        String message = error.getMessage();
        if (message == null) message = error.getClass().getSimpleName();
        return message.length() > 120 ? message.substring(0, 120) : message;
    }

    private static final class ResultHolder {
        final LinearLayout row;
        final ImageView image;
        final TextView title;
        final TextView subtitle;
        final TextView hint;

        ResultHolder(LinearLayout row, ImageView image, TextView title, TextView subtitle, TextView hint) {
            this.row = row;
            this.image = image;
            this.title = title;
            this.subtitle = subtitle;
            this.hint = hint;
        }
    }

    private final class ResultAdapter extends BaseAdapter {
        @Override
        public int getCount() {
            return results.size();
        }

        @Override
        public Object getItem(int position) {
            return results.get(position);
        }

        @Override
        public long getItemId(int position) {
            return position;
        }

        @Override
        public View getView(int position, View convertView, ViewGroup parent) {
            Result result = results.get(position);
            ResultHolder holder;
            if (convertView instanceof LinearLayout && convertView.getTag() instanceof ResultHolder) {
                holder = (ResultHolder) convertView.getTag();
            } else {
                LinearLayout row = new LinearLayout(MainActivity.this);
                row.setOrientation(LinearLayout.HORIZONTAL);
                row.setGravity(Gravity.CENTER_VERTICAL);
                row.setPadding(dp(10), dp(9), dp(10), dp(9));
                row.setBackground(rounded(CARD, 14, LINE));
                LinearLayout.LayoutParams rowParams = new LinearLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
                rowParams.bottomMargin = dp(7);
                row.setLayoutParams(rowParams);

                ImageView image = new ImageView(MainActivity.this);
                image.setScaleType(ImageView.ScaleType.CENTER_CROP);
                image.setBackground(rounded(Color.rgb(28, 33, 42), 11, 0));
                image.setClipToOutline(true);
                row.addView(image, new LinearLayout.LayoutParams(dp(62), dp(92)));

                LinearLayout copy = new LinearLayout(MainActivity.this);
                copy.setOrientation(LinearLayout.VERTICAL);
                copy.setPadding(dp(12), 0, 0, 0);
                row.addView(copy, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));

                TextView title = text("", 14.5f, TEXT, true);
                title.setMaxLines(2);
                copy.addView(title);
                TextView subtitle = text("", 11.5f, MUTED, false);
                subtitle.setMaxLines(2);
                subtitle.setPadding(0, dp(3), 0, 0);
                copy.addView(subtitle);
                TextView hint = text("", 11, ACCENT, true);
                hint.setPadding(0, dp(4), 0, 0);
                copy.addView(hint);

                holder = new ResultHolder(row, image, title, subtitle, hint);
                row.setTag(holder);
                convertView = row;
            }

            LinearLayout.LayoutParams rowParams = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            rowParams.bottomMargin = dp(7);
            holder.row.setLayoutParams(rowParams);
            holder.title.setText(result.title);
            boolean hasSubtitle = result.subtitle != null && !result.subtitle.isEmpty();
            holder.subtitle.setText(hasSubtitle ? result.subtitle : "");
            holder.subtitle.setVisibility(hasSubtitle ? View.VISIBLE : View.GONE);
            String action = result.file
                    ? (result.action != null ? result.action : "")
                    : "Open in Stremio";
            holder.hint.setText(action);
            holder.hint.setVisibility(action.isEmpty() ? View.GONE : View.VISIBLE);
            holder.image.setContentDescription(result.title);
            holder.image.setImageDrawable(null);
            holder.image.setTag(result.poster);
            if (result.poster != null && !result.poster.isEmpty()) {
                loadImage(result.poster, holder.image);
            }
            return holder.row;
        }
    }

    private void loadImage(String url, ImageView view) {
        Bitmap cached = images.get(url);
        if (cached != null) {
            view.setImageBitmap(cached);
            return;
        }
        view.setTag(url);
        pool.execute(() -> {
            try {
                HttpURLConnection connection = (HttpURLConnection) new URL(url).openConnection();
                connection.setConnectTimeout(10_000);
                connection.setReadTimeout(15_000);
                connection.setRequestProperty("user-agent", "QuantumDiscover/1.0 (Android)");
                InputStream stream = connection.getInputStream();
                Bitmap bitmap = BitmapFactory.decodeStream(stream);
                stream.close();
                connection.disconnect();
                if (bitmap == null) return;
                images.put(url, bitmap);
                main.post(() -> {
                    if (url.equals(view.getTag())) view.setImageBitmap(bitmap);
                });
            } catch (Exception ignored) {
                // A missing poster does not make the result unusable.
            }
        });
    }

    private static final class Result implements Serializable {
        final String title;
        final String subtitle;
        final String poster;
        final String type;
        final String id;
        final String play;
        final boolean file;
        final boolean adult;
        final String action;
        final boolean playable;

        Result(String title, String subtitle, String poster, String type, String id, String play,
               boolean file, boolean adult) {
            this(title, subtitle, poster, type, id, play, file, adult, "", true);
        }

        Result(String title, String subtitle, String poster, String type, String id, String play,
               boolean file, boolean adult, String action, boolean playable) {
            this.title = title;
            this.subtitle = subtitle;
            this.poster = poster;
            this.type = type;
            this.id = id;
            this.play = play;
            this.file = file;
            this.adult = adult;
            this.action = action;
            this.playable = playable;
        }
    }
}
