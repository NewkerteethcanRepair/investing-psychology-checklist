import { mountQuickRecord, quickMotiveLabel } from "./quickRecord";
import { mountDecisionCheck, decisionReviewMarkup, processSummaryMarkup, reviewReconciliationMarkup } from "./decisionCheck";
import { readExpectedDollars } from "./reconciliationReturns.mjs";
import { exitAdjustmentsMarkup } from "./exitAdjustments";
import { confirmDeletion } from "./journalDialogs";
import { parsePositionTable, mergePositionCsv } from "./okxPositions.mjs";
import { readOkxTable } from "./okxCsv.mjs";
import { parseOrderTable, mergeOrderCsv } from "./okxOrderCsv.mjs";
import { positionCheckText, positionFields, readPositionCheck, fillPositionCheck, updatePositionFields, positionGuidance } from "./positionCheck.mjs";
import { buildOrderExecutions, mergeOrderExecutions } from "./orderExecutions.mjs";
import { ORDER_HISTORY_EVENT, ORDER_HISTORY_KEY, validateOrderHistory, importOrderHistory } from "./orderHistory.mjs";
import { journalDates, recentDateRange } from "./journalDates";
import { onMounted, watch } from "vue";
import { initDecisionCards } from "./decisionCards.mjs";
import { analyzeTrades, BASES, DISCIPLINES, basisOf, disciplineOf, tradeResult } from "./journalAnalysis.mjs";

export default function useJournal(backfillEditor, adjustmentEditor) {
  onMounted(() => {
      const STORE = "investing-psychology-journal-v2";
      const LEGACY = "investing-psychology-trade-plan-v1";
      const $ = (s, root = document) => root.querySelector(s);
      const $$ = (s, root = document) => [...root.querySelectorAll(s)];
      const today = () => {
        const d = new Date();
        return new Date(d.getTime() - d.getTimezoneOffset() * 60000)
          .toISOString()
          .slice(0, 10);
      };
      const id = () =>
        globalThis.crypto?.randomUUID?.() ||
        `trade-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
      const stamp = () => new Date().toISOString();
      let trades = load();
      let localSnapshot = structuredClone(trades);
      let editingId = null;
      let cloudKnownIds = new Set();
      let syncingExecutions = false;
      let executionSyncPending = false;
      function mergeSavedOrders() {
        try {
          const raw = localStorage.getItem(ORDER_HISTORY_KEY);
          if (raw) trades = mergeOrderExecutions(trades, buildOrderExecutions(validateOrderHistory(JSON.parse(raw))));
        } catch (error) { cloudMessage("委托整理失败：" + error.message); }
      }
      async function syncExecutions() {
        if (!cloudUser) return;
        if (syncingExecutions) { executionSyncPending = true; return; }
        syncingExecutions = true;
        try {
          for (const trade of trades.filter(t => t.psychology?.orderExecution || t.psychology?.positionHistory)) {
            await cloudWriteTrade(trade, !cloudKnownIds.has(trade.id));
            cloudKnownIds.add(trade.id);
          }
          cloudMessage("OKX 执行记录已同步到云端。");
        } catch (error) { cloudReport(error); }
        finally {
          syncingExecutions = false;
          if (executionSyncPending) { executionSyncPending = false; syncExecutions(); }
        }
      }

      const CLOUD_ENV = "disciplinary-rabbit-d0bm123b1750";
      const CLOUD_KEY =
        "eyJhbGciOiJSUzI1NiIsImtpZCI6ImY4Y2ZjNDAyLTZiYjgtNDA3ZC1iYWRjLTkyZDRkMTg3NDUyMSJ9.eyJpc3MiOiJodHRwczovL2Rpc2NpcGxpbmFyeS1yYWJiaXQtZDBibTEyM2IxNzUwLmFwLXNoYW5naGFpLnRjYi1hcGkudGVuY2VudGNsb3VkYXBpLmNvbSIsInN1YiI6ImFub24iLCJhdWQiOiJkaXNjaXBsaW5hcnktcmFiYml0LWQwYm0xMjNiMTc1MCIsImV4cCI6NDA5ODIyMjg1MSwiaWF0IjoxNzk0NTM5NjUxLCJub25jZSI6IlNiM3NnUEdTUVZxRDZHUWJaNlNEdWciLCJhdF9oYXNoIjoiU2Izc2dQR1NRVnFENkdRYlo2U0R1ZyIsIm5hbWUiOiJBbm9ueW1vdXMiLCJzY29wZSI6ImFub255bW91cyIsInByb2plY3RfaWQiOiJkaXNjaXBsaW5hcnktcmFiYml0LWQwYm0xMjNiMTc1MCIsIm1ldGEiOnsicGxhdGZvcm0iOiJQdWJsaXNoYWJsZUtleSJ9LCJyb2xlIjoiYW5vbiIsImlzX2Fub255bW91cyI6dHJ1ZSwiYXBwX21ldGFkYXRhIjp7InByb3ZpZGVyIjoiYW5vbnltb3VzIiwicHJvdmlkZXJzIjpbImFub255bW91cyJdfSwidXNlcl9tZXRhZGF0YSI6eyJuYW1lIjoiQW5vbnltb3VzIn0sInVzZXJfdHlwZSI6IiIsImNsaWVudF90eXBlIjoiY2xpZW50X3VzZXIiLCJpc19zeXN0ZW1fYWRtaW4iOmZhbHNlfQ.c75M8ekxTrsv-lAH3Q6jKK5g3gddFbJLpfa3k-x4QuaByKxhgpRArtC16I_I8CSbL5L6YkPHO-n5fW3gTgxdfCiU1brgEnziVXcq9vwIIPcWRrYk47sbX9wVpv5wNaZBrr7vpN21jXHrd3nib0TYZwyiQsLQ9Pi5dhUbFa4Pjb1JlnD9io8NLfkuLfMeWvCE7as_CpWcY8Ks5LH9xna8obP5A5QMXWSlkcBF1609PWimJi_ChvFerEFFPt3sCWGeFpiIGmGcSeuX0aJVCNaGRIJaPHrFUbJbCnStWLoEEbIgAR-ogNzu0ke6b-i2yo7iu9whLqoDA4wtZcacMxxTaw";
      const CLOUD_AUTH_API =
        // disciplinary-rabbit-d0bm123b1750-1302180810.tcloudbaseapp.com
        "https://disciplinary-rabbit-d0bm123b1750.api.tcloudbasegateway.com";
      const CLOUD_REST_APIS = [
        "https://disciplinary-rabbit-d0bm123b1750.api.tcloudbasegateway.com",
      ];
      const CLOUD_SESSION_KEY = "investing-psychology-cloud-session-v1";
      let cloudSession = null;
      try {
        cloudSession = JSON.parse(
          localStorage.getItem(CLOUD_SESSION_KEY) || "null",
        );
      } catch {}
      let cloudUser = null;
      let pendingVerification = null;
      function cloudMessage(message) {
        $("#cloud-status").textContent = message;
      }
      function cloudReport(error) {
        cloudMessage(
          "云端同步失败：" +
            (error?.message || error) +
            "。本机浏览器记录仍保留。",
        );
      }
      function requireCloud(result) {
        if (result?.error) throw result.error;
        return result?.data;
      }
      function saveCloudSession(tokens, user) {
        cloudSession = {
          access_token: tokens.access_token,
          refresh_token: tokens.refresh_token,
          expires_at: Date.now() + Number(tokens.expires_in || 7200) * 1000,
          user,
        };
        cloudUser = user;
        localStorage.setItem(CLOUD_SESSION_KEY, JSON.stringify(cloudSession));
        return cloudSession;
      }
      function clearCloudSession() {
        cloudSession = null;
        cloudUser = null;
        localStorage.removeItem(CLOUD_SESSION_KEY);
      }
      async function cloudFetch(
        base,
        path,
        { method = "GET", body, anonymous = false } = {},
      ) {
        const token = anonymous
          ? CLOUD_KEY
          : (await cloudAccessToken()) || CLOUD_KEY;
        // Anonymous auth endpoints use CloudBase's public HTTP API shape and
        // should not send apikey/Authorization headers (which trigger CORS preflight).
        const headers = anonymous
          ? { Accept: "application/json" }
          : {
              Accept: "application/json",
              apikey: CLOUD_KEY,
              Authorization: "Bearer " + token,
            };
        if (body !== undefined && !anonymous)
          headers["Content-Type"] = "application/json";
        let response;
        try {
          response = await fetch(base + path, {
            method,
            headers,
            body: body === undefined ? undefined : JSON.stringify(body),
          });
        } catch (error) {
          throw new Error(
            "浏览器无法连接 CloudBase 接口：" +
              (error?.message || "网络请求失败"),
          );
        }
        const raw = await response.text();
        let data = null;
        if (raw) {
          try {
            data = JSON.parse(raw);
          } catch {
            data = raw;
          }
        }
        if (!response.ok || data?.error) {
          const detail =
            data?.error_description ||
            data?.message ||
            data?.error ||
            "HTTP " + response.status;
          throw new Error("HTTP " + response.status + ": " + detail);
        }
        return data;
      }
      async function cloudAccessToken() {
        if (!cloudSession?.access_token) return null;
        if (Number(cloudSession.expires_at || 0) > Date.now() + 60000)
          return cloudSession.access_token;
        if (!cloudSession.refresh_token) {
          clearCloudSession();
          return null;
        }
        try {
          const refreshed = await cloudFetch(CLOUD_AUTH_API, "/auth/v1/token", {
            method: "POST",
            body: {
              grant_type: "refresh_token",
              refresh_token: cloudSession.refresh_token,
            },
            anonymous: true,
          });
          saveCloudSession(refreshed, cloudSession.user);
          return cloudSession.access_token;
        } catch (error) {
          clearCloudSession();
          throw new Error("登录已过期，请重新登录。" + (error?.message || ""));
        }
      }
      async function authResult(fn) {
        try {
          return { data: await fn(), error: null };
        } catch (error) {
          return { data: null, error };
        }
      }
      function userFromTokens(tokens, login) {
        let sub = "";
        try {
          sub =
            JSON.parse(
              atob(
                tokens.access_token
                  .split(".")[1]
                  .replace(/-/g, "+")
                  .replace(/_/g, "/"),
              ),
            ).sub || "";
        } catch {}
        return {
          id: tokens.sub || sub,
          username: login || "",
          email: String(login || "").includes("@") ? login : "",
        };
      }
      const cloudAuth = {
        getSession: () =>
          authResult(async () => {
            const token = await cloudAccessToken();
            return {
              session: token
                ? { user: cloudSession.user, access_token: token }
                : null,
            };
          }),
        signInWithPassword: (credentials) =>
          authResult(async () => {
            const login = credentials.username || credentials.email;
            const tokens = await cloudFetch(CLOUD_AUTH_API, "/auth/v1/signin", {
              method: "POST",
              body: { username: login, password: credentials.password },
              anonymous: true,
            });
            const user = userFromTokens(tokens, login);
            const session = saveCloudSession(tokens, user);
            return { user, session };
          }),
        getVerification: ({ email }) =>
          authResult(() =>
            cloudFetch(CLOUD_AUTH_API, "/auth/v1/verification", {
              method: "POST",
              body: { email, target: "ANY" },
              anonymous: true,
            }),
          ),
        verify: ({ verification_id, verification_code }) =>
          authResult(() =>
            cloudFetch(CLOUD_AUTH_API, "/auth/v1/verification/verify", {
              method: "POST",
              body: { verification_id, verification_code },
              anonymous: true,
            }),
          ),
        signUp: ({ email, password, verification_token }) =>
          authResult(async () => {
            const tokens = await cloudFetch(CLOUD_AUTH_API, "/auth/v1/signup", {
              method: "POST",
              body: { email, password, verification_token },
              anonymous: true,
            });
            const user = userFromTokens(tokens, email);
            const session = saveCloudSession(tokens, user);
            return { user, session };
          }),
        signOut: () =>
          authResult(async () => {
            clearCloudSession();
            return {};
          }),
      };
      function makeCloudQuery(table) {
        let method = "GET",
          payload,
          params = new URLSearchParams(),
          executed = null;
        const query = {
          select(columns = "*") {
            method = "GET";
            params.set("select", columns);
            return this;
          },
          order(column, { ascending = true } = {}) {
            params.set("order", column + "." + (ascending ? "asc" : "desc"));
            return this;
          },
          insert(value) {
            method = "POST";
            payload = value;
            return this.execute();
          },
          update(value) {
            method = "PATCH";
            payload = value;
            return this;
          },
          delete() {
            method = "DELETE";
            return this;
          },
          eq(column, value) {
            params.set(column, "eq." + String(value));
            return this.execute();
          },
          execute() {
            if (executed) return executed;
            executed = (async () => {
              const suffix = params.toString();
              const path =
                "/v1/rdb/rest/" +
                encodeURIComponent(table) +
                (suffix ? "?" + suffix : "");
              const options = { method, body: payload };
              let lastError;
              for (const base of CLOUD_REST_APIS) {
                try {
                  return {
                    data: await cloudFetch(base, path, options),
                    error: null,
                  };
                } catch (error) {
                  lastError = error;
                  if (
                    !/Failed to fetch|NetworkError|HTTP (404|502|503)/.test(
                      String(error?.message || ""),
                    )
                  )
                    throw error;
                }
              }
              throw (
                lastError || new Error("无法连接 CloudBase PostgreSQL 接口")
              );
            })();
            return executed;
          },
          then(resolve, reject) {
            return this.execute().then(resolve, reject);
          },
        };
        return query;
      }
      const cloudDb = { from: makeCloudQuery };
      function cloudTradeRow(t) {
        return {
          id: t.id,
          trade_date: t.date,
          asset: t.asset,
          direction: t.direction || "",
          timeframe: t.timeframe || "",
          thesis: t.thesis || "",
          entry_trigger: t.entry || "",
          invalidation: t.invalidation || "",
          position_size: t.size || "",
          planned_max_loss: t.maxRisk,
          exit_plan: t.exitPlan || "",
          status: t.status === "skipped" ? "cancelled" : t.status || "planned",
          psychology: t.psychology || {},
          review: t.review || "",
          updated_at: t.updatedAt || stamp(),
        };
      }
      function fromCloudTrade(r, actions) {
        return {
          id: r.id,
          date: r.trade_date,
          asset: r.asset,
          direction: r.direction || "",
          timeframe: r.timeframe || "",
          thesis: r.thesis || "",
          entry: r.entry_trigger || "",
          invalidation: r.invalidation || "",
          size: r.position_size || "",
          maxRisk:
            r.planned_max_loss == null ? null : Number(r.planned_max_loss),
          exitPlan: r.exit_plan || "",
          status: r.status === "cancelled" && r.psychology?.opportunitySkipped ? "skipped" : r.status || "planned",
          psychology: r.psychology || {},
          review: r.review || "",
          createdAt: r.psychology?.positionHistory?.openedAt || r.psychology?.orderExecution?.orders?.[0]?.["Order Time"] || (r.psychology?.decisionCheck && r.psychology.recordedAt) || r.created_at || stamp(),
          updatedAt: r.updated_at || r.created_at || stamp(),
          actions: r.psychology?.orderExecution?.actions || actions
            .filter((a) => a.trade_id === r.id)
            .map((a) => ({
              id: a.id,
              at: a.occurred_at,
              type: a.action_type,
              ...decodeActionNote(a.note || ""),
              pnl: a.realized_pnl == null ? null : Number(a.realized_pnl),
            })),
        };
      }
      async function cloudLoad() {
        const [tr, ar] = await Promise.all([
          cloudDb
            .from("trade_records")
            .select("*")
            .order("created_at", { ascending: false }),
          cloudDb
            .from("trade_actions")
            .select("*")
            .order("occurred_at", { ascending: false }),
        ]);
        const records = requireCloud(tr) || [],
          actions = requireCloud(ar) || [];
        cloudKnownIds = new Set(records.map(r => r.id));
        trades = records.map((r) => fromCloudTrade(r, actions));
        mergeSavedOrders();
        persist();
        render();
        cloudMessage(
          `已连接云端：${
            cloudUser?.email || cloudUser?.username || "当前账户"
          }，共 ${trades.length} 条记录。`,
        );
        $("#cloud-login-controls").classList.add("hidden");
        $("#cloud-user-controls").classList.remove("hidden");
      }
      async function cloudWriteTrade(t, isNew = false) {
        if (!cloudUser) return;
        const q = cloudDb.from("trade_records");
        const result = isNew
          ? await q.insert(cloudTradeRow(t))
          : await q.update(cloudTradeRow(t)).eq("id", t.id);
        requireCloud(result);
      }
      async function cloudWriteAction(t, a) {
        if (!cloudUser) return;
        requireCloud(
          await cloudDb.from("trade_actions").insert({
            id: a.id,
            trade_id: t.id,
            action_type: a.type,
            note: encodeActionNote(a),
            realized_pnl: a.pnl,
            occurred_at: a.at,
          }),
        );
        requireCloud(
          await cloudDb
            .from("trade_records")
            .update({ status: t.status, psychology: t.psychology || {}, updated_at: t.updatedAt })
            .eq("id", t.id),
        );
      }
      async function cloudUpdateAction(t, a) {
        if (!cloudUser) return;
        requireCloud(
          await cloudDb.from("trade_actions").update({
            action_type: a.type,
            note: encodeActionNote(a),
            realized_pnl: a.pnl,
            occurred_at: a.at,
          }).eq("id", a.id),
        );
        requireCloud(
          await cloudDb.from("trade_records")
            .update({ status: t.status, psychology: t.psychology || {}, updated_at: t.updatedAt })
            .eq("id", t.id),
        );
      }
      async function cloudStart(user) {
        cloudUser = user;
        await cloudLoad();
        await syncExecutions();
      }
      async function cloudLogin() {
        const login = $("#cloud-user").value.trim(),
          password = $("#cloud-password").value;
        if (!login || !password) {
          cloudMessage("请输入用户名或邮箱，以及密码。");
          return;
        }
        $("#cloud-login").disabled = true;
        cloudMessage("正在登录并读取云端记录…");
        try {
          const credentials = login.includes("@")
            ? { email: login, password }
            : { username: login, password };
          const result = await cloudAuth.signInWithPassword(credentials);
          const data = requireCloud(result);
          if (!data?.user) throw new Error("登录没有返回用户信息");
          $("#cloud-password").value = "";
          await cloudStart(data.user);
        } catch (error) {
          cloudReport(error);
        } finally {
          $("#cloud-login").disabled = false;
        }
      }
      async function cloudRegister() {
        const email = $("#cloud-user").value.trim(),
          password = $("#cloud-password").value;
        if (!email.includes("@")) {
          cloudMessage("注册时请在“用户名或邮箱”中填写邮箱地址。");
          return;
        }
        if (!password) {
          cloudMessage("请先设置登录密码。");
          return;
        }
        const button = $("#cloud-register");
        button.disabled = true;
        try {
          if (!pendingVerification) {
            const raw = await cloudAuth.getVerification({ email });
            if (raw?.error) throw raw.error;
            const v = raw?.data || raw;
            if (!v?.verification_id)
              throw new Error(
                "没有取得验证码编号，请确认身份认证中已启用邮箱验证码。",
              );
            pendingVerification = { id: v.verification_id, email };
            $("#cloud-otp").classList.remove("hidden");
            button.textContent = "验证并完成注册";
            cloudMessage(
              `验证码已发送到 ${email}，输入邮件中的验证码后再点“验证并完成注册”。`,
            );
            return;
          }
          const code = $("#cloud-otp").value.trim();
          if (!code) {
            cloudMessage("请输入邮箱收到的验证码。");
            return;
          }
          const verifiedRaw = await cloudAuth.verify({
            verification_id: pendingVerification.id,
            verification_code: code,
          });
          if (verifiedRaw?.error) throw verifiedRaw.error;
          const verified = verifiedRaw?.data || verifiedRaw;
          const signupRaw = await cloudAuth.signUp({
            email: pendingVerification.email,
            verification_code: code,
            verification_token: verified.verification_token,
            password,
          });
          if (signupRaw?.error) throw signupRaw.error;
          let user = (signupRaw?.data || signupRaw)?.user;
          if (!user) {
            const loginRaw = await cloudAuth.signInWithPassword({
              email: pendingVerification.email,
              password,
            });
            if (loginRaw?.error) throw loginRaw.error;
            user = (loginRaw?.data || loginRaw)?.user;
          }
          pendingVerification = null;
          $("#cloud-otp").value = "";
          $("#cloud-otp").classList.add("hidden");
          button.textContent = "注册新账号";
          $("#cloud-password").value = "";
          await cloudStart(user);
          cloudMessage("账号注册成功，已登录并连接云端。");
        } catch (error) {
          cloudReport(error);
        } finally {
          button.disabled = false;
        }
      }
      async function cloudImportLocal() {
        if (!cloudUser) return;
        const pending = localSnapshot.filter(
          (t) => t?.id && !trades.some((c) => c.id === t.id),
        );
        if (!pending.length) {
          cloudMessage("没有待导入的本机记录。");
          return;
        }
        const button = $("#cloud-import-local");
        button.disabled = true;
        let count = 0;
        try {
          for (const t of pending) {
            await cloudWriteTrade(t, true);
            for (const a of t.actions || []) await cloudWriteAction(t, a);
            count++;
          }
          await cloudLoad();
          cloudMessage(`已导入 ${count} 条本机记录到云端。`);
        } catch (error) {
          cloudReport(error);
        } finally {
          button.disabled = false;
        }
      }
      async function cloudInit() {
        if (!CLOUD_AUTH_API || !CLOUD_REST_APIS.length) {
          cloudMessage("CloudBase 环境配置缺失。");
          return;
        }
        try {
          const result = await cloudAuth.getSession();
          if (result?.error) throw result.error;
          if (result?.data?.session?.user)
            await cloudStart(result.data.session.user);
        } catch (error) {
          cloudReport(error);
        }
      }

      const decisionCards = initDecisionCards({ $, esc, id, stamp, getTrades: () => trades.filter(t => !isExecutionRecord(t)) });
      const quickWrites = new Map();
      function saveQuickTrade(trade, previous, delta, refresh = render) {
          const index = previous ? trades.indexOf(previous) : 0;
          if (index < 0) return false;
          trades.splice(index, previous ? 1 : 0, trade);
          if (!persist()) {
            trades.splice(index, 1, ...(previous ? [previous] : []));
            return false;
          }
          refresh();
          if (cloudUser) {
            const pending = (quickWrites.get(trade.id) || Promise.resolve()).then(async () => {
              await cloudWriteTrade(trade, !previous);
              if (delta.added) await cloudWriteAction(trade, delta.added);
              if (delta.changed) requireCloud(await cloudDb.from("trade_actions").update({note: encodeActionNote(delta.changed)}).eq("id", delta.changed.id));
              if (delta.removed) requireCloud(await cloudDb.from("trade_actions").delete().eq("id", delta.removed));
            });
            quickWrites.set(trade.id, pending);
            pending.catch(cloudReport).finally(() => { if (quickWrites.get(trade.id) === pending) quickWrites.delete(trade.id); });
          }
          return true;
      }
      const quickRecord = mountQuickRecord($("#quick-record"), {getTrades: () => trades, id, today, stamp, save: saveQuickTrade});
      const decisionCheck = mountDecisionCheck($("#decision-check"), {getTrades: () => trades, id, today, stamp, save: saveQuickTrade});
      for (const buttonId of ["open-decision-backfill", "create-decision-backfill"]) {
        $("#" + buttonId).addEventListener("click", () => openBackfill());
      }
      function openBackfill(trade) {
        const account = cloudUser?.id;
        backfillEditor.value.open(trade, fields => {
          if (cloudUser?.id !== account) return "账户已切换，请重新打开补录。";
          const current = trade ? trades.find(t => t.id === trade.id) : null;
          if (trade && !current) return "找不到这条补录记录。";
          if (!fields.date || fields.date > today()) return "请选择今天或更早的日期。";
          return saveDecisionReview(fields, current, true) ? "" : "保存失败，请重试。";
        });
      }
      function openAdjustments(trade) {
        const account = cloudUser?.id;
        adjustmentEditor.value.open(trade.psychology.exitAdjustments, adjustments => {
          if (cloudUser?.id !== account) return "账户已切换，请重新打开这条决策。";
          const current = trades.find(t => t.id === trade.id);
          if (!current) return "找不到这条决策。";
          const next = structuredClone(current);
          next.psychology.exitAdjustments = adjustments;
          next.updatedAt = stamp();
          const saved = saveQuickTrade(next, current, {}, () => {
            const panel = $(`#trade-list [data-id="${CSS.escape(next.id)}"] .exit-adjustments`);
            if (panel) panel.outerHTML = exitAdjustmentsMarkup(next, esc);
            renderAnalysis();
          });
          if (!saved) return "保存失败，请重试。";
          quickRecord.notifySaved(next.asset + " · 调整记录已保存");
          return "";
        });
      }
      function optionalNumber(value) {
        if (value == null || value === "") return undefined;
        const number = Number(value);
        return Number.isFinite(number) ? number : undefined;
      }
      function saveDecisionReview(fields, previous, isBackfill = false) {
        const {outcome, lesson, expectedResult, expectedAmount, actualPnl, actualReturnPct, date, asset, action} = fields;
        const review = previous?.psychology.processReview;
        const at = stamp();
        const next = previous ? structuredClone(previous) : {id: id(), createdAt: at, actions: [], maxRisk: null, psychology: {}};
        const legacyAmount = review?.expectedAmount;
        const preserveLegacy = expectedResult === review?.expectedResult && readExpectedDollars(legacyAmount) === null;
        const amount = expectedAmount == null || expectedAmount === "" ? (preserveLegacy ? legacyAmount || "" : "") : Number(expectedAmount);
        if (isBackfill) {
          next.date = date;
          next.asset = asset.trim();
          next.status = outcome === "noTrade" ? "skipped" : "closed";
          next.psychology.stage = "after";
          next.psychology.recordedAt ||= at;
          next.psychology.opportunitySkipped = outcome === "noTrade";
          next.psychology.decisionCheck = {action};
        }
        next.psychology.processReview = {
          outcome,
          expectedResult,
          expectedAmount: expectedResult ? amount : "",
          actualPnl: optionalNumber(actualPnl),
          actualReturnPct: optionalNumber(actualReturnPct),
          lesson: (lesson || "").trim(),
          ...(review?.result ? {result: review.result} : {}),
          at,
        };
        next.updatedAt = at;
        if (!saveQuickTrade(next, previous, {})) return false;
        quickRecord.notifySaved(next.asset + (isBackfill ? " · 补录已保存" : " · 决策复盘已保存"));
        return true;
      }

      function load() {
        try {
          const current = JSON.parse(localStorage.getItem(STORE) || "null");
          if (Array.isArray(current)) return current;
          const old = JSON.parse(localStorage.getItem(LEGACY) || "null");
          if (
            old &&
            Object.values(old).some((v) => v !== "" && v !== false && v != null)
          ) {
            const migrated = [
              {
                id: id(),
                createdAt: stamp(),
                date: old["trade-date"] || today(),
                asset: old.instrument || "待补标的",
                direction: "",
                timeframe: "",
                thesis: old.reason || "",
                entry: old.entry || "",
                invalidation: old.invalid || "",
                size: "",
                maxRisk: null,
                exitPlan: old.exit || "",
                status: "planned",
                psychology: {
                  anchor: !!old["anchor-check"],
                  regret: !!old["regret-check"],
                  evidence: !!old["evidence-check"],
                  flatCheck: !!old["urge-check"],
                },
                actions: [],
                review: old.review || "",
                migrationNote:
                  "从旧版单条表单迁移；请核对并补充仓位、最大风险与方向。",
              },
            ];
            localStorage.setItem(STORE, JSON.stringify(migrated));
            return migrated;
          }
        } catch {}
        return [];
      }
      function persist() {
        try {
          localStorage.setItem(STORE, JSON.stringify(trades));
          if (!cloudUser) localSnapshot = structuredClone(trades);
          window.dispatchEvent(new Event("journal-updated"));
          return true;
        } catch {
          alert("浏览器存储失败。请导出备份后清理空间，或使用其他浏览器。");
          return false;
        }
      }
      function esc(value = "") {
        return String(value).replace(
          /[&<>"']/g,
          (c) =>
            ({
              "&": "&amp;",
              "<": "&lt;",
              ">": "&gt;",
              '"': "&quot;",
              "'": "&#39;",
            }[c]),
        );
      }
      function money(n) {
        return new Intl.NumberFormat("en-US", {
          style: "currency",
          currency: "USD",
        }).format(Number(n) || 0);
      }
      const ACTION_DATA_MARKER = "\n<!--trade-data:";
      function encodeActionNote(action) {
        const data = { size: action.size ?? "", price: action.price ?? "", unrealizedPnl: action.unrealizedPnl ?? null };
        return `${action.note || ""}${ACTION_DATA_MARKER}${encodeURIComponent(JSON.stringify(data))}-->`;
      }
      function decodeActionNote(note = "") {
        const markerIndex = note.lastIndexOf(ACTION_DATA_MARKER);
        if (markerIndex < 0) return { note, size: "", price: "", unrealizedPnl: null };
        try {
          const data = JSON.parse(decodeURIComponent(note.slice(markerIndex + ACTION_DATA_MARKER.length, -3)));
          return { note: note.slice(0, markerIndex), size: data.size || "", price: data.price || "", unrealizedPnl: data.unrealizedPnl == null ? null : Number(data.unrealizedPnl) };
        } catch { return { note, size: "", price: "", unrealizedPnl: null }; }
      }
      function latestUnrealizedPnl(t) {
        return [...(t.actions || [])].filter((action) => action.type === "mark" && action.unrealizedPnl != null)
          .sort((a, b) => b.at.localeCompare(a.at))[0]?.unrealizedPnl ?? null;
      }
      function statusLabel(s) {
        return (
          {
            planned: "计划中",
            open: "持仓中",
            closed: "已结束",
            cancelled: "已取消",
            skipped: "已跳过机会",
          }[s] || "计划中"
        );
      }
      function actionLabel(a) {
        return (
          {
            entry: "执行进场",
            add: "加仓",
            reduce: "减仓",
            stop: "调整止损",
            take: "部分止盈",
            exit: "完全退出",
            stopped: "止损退出",
            reassess: "重新评估",
            cancel: "取消计划",
            note: "备注",
            mark: "浮动盈亏更新",
          }[a] || a
        );
      }
      const percent = (value) => value == null ? "—" : `${(value * 100).toFixed(1)}%`;
      function amount(value, currency) {
        const decimals = /^(?:USD|USDT|USDC|CNY|EUR)$/i.test(currency) ? 2 : 8;
        return `${Number(value).toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: decimals })} ${esc(currency)}`;
      }
      function currencyTotals(currencies, field = "net", average = false) {
        const values = Object.entries(currencies).sort(([a], [b]) => a.localeCompare(b));
        return values.length ? values.map(([currency, values]) => `<span class="currency-total ${values[field] < 0 ? "negative" : values[field] > 0 ? "positive" : ""}">${amount(average ? values[field] / values.count : values[field], currency)}</span>`).join("") : "—";
      }
      function confirmedEntry(t) {
        if (t.status !== "open" || t.psychology?.result || t.actions?.length !== 1) return null;
        const action = t.actions[0];
        return action.type === "entry" && action.note === "已确认实际进场；当时心理记录保留。" && action.pnl == null && !action.price && !action.size && action.unrealizedPnl == null ? action : null;
      }
      function needsReview(t) {
        if (t.psychology?.decisionCheck) return !t.psychology.processReview?.outcome;
        if (t.psychology?.positionHistory) return false;
        const opportunity = decisionCards.opportunityResult(t);
        if (t.psychology?.orderExecution) return false;
        if (opportunity && ["closed", "skipped"].includes(t.status) && opportunity.eligible && !opportunity.paired) return true;
        return t.status === "closed" && (!tradeResult(t).known || disciplineOf(t) === "unknown");
      }
      function invalidateReview(t, type, pnl = null) {
        if (t.psychology?.result && (!["note", "mark", "reassess"].includes(type) || (pnl != null && pnl !== "")))
          t.psychology.result.stale = true;
      }
      function accountingTrades(records) {
        const positions = records.filter(t => t.psychology?.positionHistory);
        if (positions.length) return positions;
        const orders = records.filter(t => t.psychology?.orderExecution);
        if (orders.length) return orders;
        return records;
      }
      function pnlSourceLabel(records) {
        const source = records[0]?.psychology;
        if (source?.positionHistory) return "按 OKX 仓位 CSV 汇总，含已计入的手续费与资金费";
        if (source?.orderExecution) return "按 OKX 委托整理的完整交易汇总，未含资金费";
        return "按旧版 OKX 导入记录汇总";
      }
      function renderSummary(candidates) {
        const records = accountingTrades(candidates);
        const all = analyzeTrades(records);
        const bothSources = records[0]?.psychology?.positionHistory &&
          candidates.some(t => t.psychology?.orderExecution);
        $("#pnl-source-label").textContent = bothSources
          ? "当前筛选同时有两种来源，汇总采用仓位 CSV（含手续费与已计入的资金费）"
          : pnlSourceLabel(records);
        $("#journal-summary-empty").classList.toggle("hidden", records.length > 0);
        $("#journal-summary-metrics").classList.toggle("hidden", records.length === 0);
        $("#sample-count").textContent = all.count;
        $("#review-count").textContent = records.filter(t => t.psychology?.positionHistory ? !t.psychology.positionHistory.closed || t.psychology.positionHistory.net == null : t.psychology?.orderExecution && !t.psychology.orderExecution.complete).length;
        $("#settled-pnl").innerHTML = currencyTotals(all.currencies);
        $("#discipline-rate").textContent = percent(all.winRate);
        $("#discipline-scope").textContent = `盈利 ${all.wins} / 亏损 ${all.losses} / 持平 ${all.flats} · 仅完整且有结果的交易`;
      }
      function analysisRows(rows, total, includeShare = true) {
        return rows.map(row => {
          const lossShares = Object.entries(total.currencies).sort(([a], [b]) => a.localeCompare(b)).map(([currency, values]) =>
            `<span class="currency-total">${values.loss ? percent((row.currencies[currency]?.loss || 0) / values.loss) : "—"} ${esc(currency)}</span>`).join("") || "—";
          return `<tr><th scope="row">${esc(row.label)}${row.settled > 0 && row.settled < 20 ? '<small class="sample-warning">结果少于 20 笔，谨慎解读</small>' : ""}</th><td>${row.count}</td>${includeShare ? `<td><span class="share-bar" style="--share:${Math.round(row.share * 100)}%"></span>${percent(row.share)}</td>` : ""}<td>${row.settled} / ${row.pending}</td><td>${row.wins} / ${row.losses} / ${row.flats}</td><td>${percent(row.winRate)}</td><td>${currencyTotals(row.currencies)}</td>${includeShare ? `<td>${currencyTotals(row.currencies, "net", true)}</td><td>${lossShares}</td>` : ""}</tr>`;
        }).join("");
      }
      function renderAnalysis() {
        decisionCards.refresh();
        const decisions = trades.filter(t => !isExecutionRecord(t));
        const manualTrades = decisions.filter(t => !t.psychology?.decisionCheck);
        const currencySelect = $("#analysis-currency");
        const selected = currencySelect.value;
        const currencies = [...new Set([...manualTrades.map(t => tradeResult(t).currency), ...manualTrades.flatMap(t => t.psychology?.decisionCard ? [t.psychology.decisionCard.currency] : [])])].sort();
        currencySelect.innerHTML = '<option value="all">全部 · 分币种显示</option>' + currencies.map(c => `<option value="${esc(c)}">${esc(c)}</option>`).join("");
        currencySelect.value = currencies.includes(selected) ? selected : "all";
        const from = journalDates.from, to = journalDates.to;
        $("#review-reconciliation").innerHTML = from && to && from > to
          ? '<p class="notice">起始日期不能晚于结束日期。请调整筛选。</p>'
          : reviewReconciliationMarkup(decisions, from, to, esc);
        $("#decision-process-summary").innerHTML = processSummaryMarkup(decisions, from, to);
        if (from && to && from > to) {
          $("#analysis-scope").textContent = "起始日期不能晚于结束日期。请调整筛选。";
          ["analysis-metrics", "analysis-table", "discipline-table", "opportunity-table"].forEach(id => $("#" + id).replaceChildren());
          $("#opportunity-scope").textContent = "请调整日期范围。";
          return;
        }
        decisionCards.renderAnalysis({ from, to, stage: $("#analysis-stage").value, currency: currencySelect.value });
        const stats = analyzeTrades(manualTrades, { from, to, stage: $("#analysis-stage").value, currency: currencySelect.value, dimension: $("#analysis-dimension").value });
        $("#analysis-scope").textContent = `按手填的详细交易记录统计。当前筛选含 ${stats.count} 笔交易，其中 ${stats.settled} 笔有最终结果。`;
        $("#analysis-metrics").innerHTML = `<div class="metric"><div class="metric-label">当前交易样本</div><div class="metric-value">${stats.count}</div><div class="metric-sub">不含未执行与已取消</div></div><div class="metric"><div class="metric-label">有最终结果</div><div class="metric-value">${stats.settled}</div><div class="metric-sub">盈利 ${stats.wins} / 亏损 ${stats.losses} / 持平 ${stats.flats}</div></div><div class="metric"><div class="metric-label">已结束胜率</div><div class="metric-value">${percent(stats.winRate)}</div><div class="metric-sub">盈利笔数 / 有结果的已结束笔数</div></div><div class="metric"><div class="metric-label">最终净盈亏</div><div class="metric-value compact-value">${currencyTotals(stats.currencies)}</div><div class="metric-sub">按整笔净额，分币种累计</div></div>`;
        $("#analysis-table").innerHTML = stats.count ? `<table class="analysis-table"><caption>按所选维度比较交易占比和最终结果</caption><thead><tr><th scope="col">分组</th><th scope="col">交易笔数</th><th scope="col">交易占比</th><th scope="col">有结果 / 待结果</th><th scope="col">盈 / 亏 / 平</th><th scope="col">胜率</th><th scope="col">净盈亏</th><th scope="col">平均每笔结果</th><th scope="col">占全部净亏损</th></tr></thead><tbody>${analysisRows(stats.groups, stats)}</tbody></table>` : '<div class="empty"><strong>还没有可比较的交易</strong>先记录一笔交易的心理状态；实际进场后计入样本，结束后补上盈亏。</div>';
        $("#discipline-table").innerHTML = stats.count ? `<table class="analysis-table"><caption>实际执行与结果对照</caption><thead><tr><th scope="col">最终执行情况</th><th scope="col">交易笔数</th><th scope="col">有结果 / 待结果</th><th scope="col">赚钱 / 亏损 / 持平</th><th scope="col">胜率</th><th scope="col">净盈亏</th></tr></thead><tbody>${analysisRows(stats.discipline, stats, false)}</tbody></table>` : "";
      }
      function matchesDate(day, from, to) {
        if (!from && !to) return true;
        return Boolean(day) && (!from || day >= from) && (!to || day <= to);
      }
      function executionDate(trade) {
        const position = trade.psychology?.positionHistory;
        const updatedAt = position && new Date(position.updated);
        return updatedAt && Number.isFinite(updatedAt.getTime())
          ? localDateTimeValue(updatedAt).slice(0, 10)
          : trade.psychology?.orderExecution?.lastAt?.slice(0, 10) || trade.date;
      }
      function renderExecutions() {
        const {executionFrom: from, executionTo: to} = journalDates;
        const query = $("#execution-search").value.trim().toLowerCase();
        const status = $("#execution-status-filter").value;
        const matchesType = {
          execution: isExecutionRecord,
          position: t => Boolean(t.psychology?.positionHistory),
          order: t => Boolean(t.psychology?.orderExecution),
        }[$("#execution-type-filter").value];
        const records = trades.filter(t =>
          matchesType(t) && matchesDate(executionDate(t), from, to) &&
          (status === "all" || status === t.status) &&
          (!query || JSON.stringify(t).toLowerCase().includes(query)));
        renderSummary(records);
        renderTradeList($("#execution-list"), records, $("#execution-sort-filter").value);
      }
      function renderHistory() {
        const {historyFrom: from, historyTo: to} = journalDates;
        const query = $("#search").value.trim().toLowerCase();
        const filter = $("#status-filter").value;
        const decisions = trades.filter(t => !isExecutionRecord(t));
        const records = decisions
          .filter(
            (t) =>
              matchesDate(t.date, from, to) &&
              (filter === "all" || t.status === filter) &&
              ($("#review-filter").value !== "pending" || needsReview(t)) &&
              (!query || JSON.stringify(t).toLowerCase().includes(query)),
          );
        $("#history-count").textContent = decisions.length;
        renderTradeList($("#trade-list"), records, $("#sort-filter").value);
      }
      function render() {
        quickRecord.refreshAssets();
        renderHistory();
        renderExecutions();
        renderAnalysis();
      }
      function renderTradeList(list, records, sortOrder) {
        records.sort((a, b) =>
          sortOrder === "newest"
            ? (b.createdAt || "").localeCompare(a.createdAt || "")
            : (a.createdAt || "").localeCompare(b.createdAt || ""),
        );
        if (!records.length) {
          list.innerHTML =
            '<div class="empty"><strong>当前筛选下没有记录</strong></div>';
          return;
        }
        list.innerHTML = records
          .map((t) => {
            if (t.psychology?.decisionCheck) return decisionReviewMarkup(t, esc);
            if (t.psychology?.positionHistory) {
              const p = t.psychology.positionHistory;
              const moneyField = n => n == null ? "未提供" : amount(n, p.currency);
              return `<article class="panel trade-card" data-id="${esc(t.id)}"><div class="trade-name"><h3>${esc(t.asset)}</h3><span class="tag">OKX 仓位 CSV</span><span>${esc(t.direction)} · ${p.closed ? "已平仓" : esc(p.type)}</span></div>
                <p>${esc(formatTime(p.openedAt))} → ${esc(formatTime(p.updated))}</p>
                <strong>${p.closed ? "整笔净盈亏" : "截至导出时已实现净额"} · ${moneyField(p.net)}</strong>
                <p>平仓盈亏 ${moneyField(p.gross)} · 手续费 ${moneyField(p.fee)} · 资金费 ${moneyField(p.funding)} · 强平清算费 ${moneyField(p.liquidation)}</p></article>`;
            }
            if (t.psychology?.orderExecution) return orderExecutionMarkup(t);
            const executionRecord = isExecutionRecord(t);
            const result = tradeResult(t);
            const pnl = result.pnl;
            const unrealizedPnl = latestUnrealizedPnl(t);
            const actions = [...(t.actions || [])].sort((a, b) =>
              b.at.localeCompare(a.at),
            );
            const badgeClass =
              t.status === "open"
                ? "open"
                : t.status === "closed"
                ? "closed"
                : t.status === "cancelled"
                ? "cancelled"
                : "planned";
            const tags = [
              t.direction,
              t.timeframe,
              t.size ? `仓位 ${t.size}` : "",
              Number(t.maxRisk) > 0 ? `最大风险 ${money(t.maxRisk)}` : "",
            ].filter(Boolean);
            return `<article class="panel trade-card" data-id="${esc(t.id)}">
          <div class="trade-top"><div><div class="trade-name"><h3>${esc(
            t.asset || "未命名标的",
          )}</h3><span class="record-type-badge ${executionRecord ? "execution" : "decision"}">${executionRecord ? "执行历史" : "心理记录"}</span><span class="badge ${badgeClass}">${statusLabel(
              t.status,
            )}</span>${
              t.direction ? `<span class="tag">${esc(t.direction)}</span>` : ""
            }</div><div class="trade-date">${executionRecord ? "开仓日期" : "交易日期"} ${esc(
              t.date || "未填写",
            )} · ${actions.length} 条后续记录</div></div>
            <div class="trade-stats"><div><div class="metric-label">${t.psychology?.result ? "整笔最终净盈亏" : "已填流水合计"}</div><div class="pnl ${
              pnl > 0 ? "positive" : pnl < 0 ? "negative" : ""
            }">${result.known ? amount(pnl, result.currency) : t.psychology?.result?.stale ? "流水有变，请重新核对" : "未填写"}</div></div>${unrealizedPnl == null ? "" : `<div><div class="metric-label">最新浮动盈亏</div><div class="pnl ${unrealizedPnl > 0 ? "positive" : unrealizedPnl < 0 ? "negative" : ""}">${money(unrealizedPnl)}</div></div>`}</div></div>
          <div class="trade-meta">${tags
            .map((x) => `<span class="tag">${esc(x)}</span>`)
            .join("")}</div>
          ${decisionCards.snapshot(t)}
          <div class="mind-snapshot"><span><small>当时动机</small><strong>${esc(quickMotiveLabel(t.psychology?.quickRecord) || BASES[basisOf(t)])}</strong></span><span><small>情绪 / 冲动</small><strong>${esc(t.psychology?.emotion || "未记录")} · ${t.psychology?.urgeScore == null ? "强度未填" : esc(t.psychology.urgeScore) + "/10"}</strong></span><span><small>最终规则执行</small><strong>${esc(DISCIPLINES[disciplineOf(t)])}</strong></span></div>
          ${t.psychology?.openingCheck ? `<p class="original-plan"><strong>开仓后首次核对</strong> · ${esc(positionCheckText(t.psychology.openingCheck))}</p>` : ""}
          ${executionRecord ? "" : `<div class="trade-controls"><button class="secondary" data-action="edit" type="button">修改下单记录</button>${["planned", "skipped", "open"].includes(t.status) ? `<button class="${t.status === "skipped" ? "quiet" : "secondary"}" data-action="position-check" type="button">${t.status === "open" ? "做一次持仓检查" : "已实际成交？登记开仓"}</button>` : ""}${confirmedEntry(t) ? '<button class="quiet" data-action="undo-entry" type="button">撤销进场确认</button>' : ""}<button class="primary" data-action="review" type="button">${needsReview(t) ? "补结果 / 核对规则" : t.status === "closed" ? "查看 / 修改复盘" : "结束 / 复盘"}</button></div>
          ${reviewMarkup(t)}`}
          ${executionRecord ? '<div class="trade-controls"><span class="tag">OKX 导入 · 事后数据</span></div>' : `<div class="trade-controls"><label class="status-control">当前状态<select data-status-for="${esc(t.id)}" aria-label="修改${esc(t.asset || "该记录")}状态"><option value="skipped" ${t.status === "skipped" ? "selected" : ""}>已跳过机会</option><option value="planned" ${t.status === "planned" ? "selected" : ""}>计划中</option><option value="open" ${t.status === "open" ? "selected" : ""}>持仓中</option><option value="closed" ${t.status === "closed" ? "selected" : ""}>已结束</option><option value="cancelled" ${t.status === "cancelled" ? "selected" : ""}>已取消</option></select></label><button class="danger" data-action="delete" type="button">删除记录</button></div>`}
          <details class="trade-details"><summary>${executionRecord ? "执行数据与盈亏详情" : "当时记录与操作流水"}</summary>
            <div class="detail-grid">
              ${detail("交易理由", t.thesis)}${detail(
              "进场触发",
              t.entry,
            )}${detail("判断失效 / 止损", t.invalidation)}${detail(
              "退出 / 重新评估",
              t.exitPlan,
            )}${detail("下单时心理记录", executionRecord ? "OKX 执行历史（事后导入）；源文件不含事前心理信息。" : psychText(t.psychology))}${detail(
              "事后复盘",
              t.review,
            )}${t.migrationNote ? detail("迁移提醒", t.migrationNote) : ""}
            </div>${t.psychology?.stage === "before" && t.psychology?.gateOutcome === "blocked" ? '<div class="gate-block-notice">事前检查未全部通过 · 请调整后再考虑执行</div>' : ""}
            ${executionRecord ? '<p class="event-note">OKX 仓位历史只提供实际开平仓与盈亏，不包含事前决策和心理记录。</p>' :
              `<h4 class="action-title">追加后续操作</h4>${t.status === "closed" || t.status === "cancelled" ? '<p class="event-note">这条记录已结束 / 取消；补录“执行进场”或“加仓”会重新标记为持仓中。</p>' : ""}<form class="action-form" data-action-form="${esc(
                    t.id,
                  )}">
              <div><label>操作类型</label><select name="type"><option value="entry">执行进场</option><option value="add">加仓</option><option value="reduce">减仓</option><option value="stop">调整止损</option><option value="take">部分止盈</option><option value="exit">完全退出</option><option value="stopped">止损退出</option><option value="mark">浮动盈亏更新</option><option value="reassess">重新评估</option><option value="cancel">取消计划</option><option value="note">备注</option></select></div>
              <div><label>本次数量 / 金额（可空）</label><input name="size" placeholder="例如 0.2 BTC 或 500 USD"></div>
              <div><label>成交 / 观察价格（可空）</label><input name="price" inputmode="decimal" placeholder="例如 68000"></div>
              <p class="wide holding-guidance" data-action-guidance role="status"></p>
              <div class="wide"><label>操作说明</label><textarea name="note" placeholder="发生了什么？为什么这样处理？" required></textarea></div>
              <div><label>本次已实现盈亏 USD（浮动盈亏更新请留空）</label><input name="pnl" type="number" step="0.01" placeholder="亏损填负数"></div>
              <div><label>当前浮动盈亏 USD（仅“浮动盈亏更新”填写）</label><input name="unrealizedPnl" type="number" step="0.01" placeholder="亏损填负数"></div><button class="primary" type="submit">追加记录</button>
            </form>`
            }
            <div class="timeline">${
              actions.length
                ? actions
                    .map(
                      (a) =>
                        `<div class="event"><div class="event-time">${formatTime(
                          a.at,
                        )}</div><div><strong>${esc(
                          actionLabel(a.type),
                        )}</strong>${
                          a.note
                            ? `<div class="event-note">${esc(a.note)}</div>`
                            : ""
                        }${a.size || a.price ? `<div class="event-note">${a.size ? `数量 / 金额：${esc(a.size)} ` : ""}${a.price ? `· 价格：${esc(a.price)}` : ""}</div>` : ""}</div><div class="event-pnl ${
                          Number(a.type === "mark" ? a.unrealizedPnl : a.pnl) > 0
                            ? "positive"
                            : Number(a.type === "mark" ? a.unrealizedPnl : a.pnl) < 0
                            ? "negative"
                            : ""
                        }">${
                          a.type === "mark" && a.unrealizedPnl != null ? `浮动 ${money(a.unrealizedPnl)}` : a.pnl == null || a.pnl === "" ? "" : money(a.pnl)
                        } ${executionRecord ? "" : `<button class="event-edit" data-action="edit-event" data-event-id="${esc(
                          a.id,
                        )}" type="button" title="编辑这条操作">编辑</button><button class="event-remove" data-action="remove-event" data-event-id="${esc(
                          a.id,
                        )}" type="button" title="删除这条操作">×</button>`}</div></div>`,
                    )
                    .join("")
                : '<div class="empty" style="padding:17px">还没有后续操作。进场、调整、退出和复盘都可追加在这里。</div>'
            }</div>
          </details></article>`;
          })
          .join("");
      }
      function orderExecutionMarkup(t) {
        const x = t.psychology.orderExecution;
        const label = x.complete ? "已平仓" : x.startMissing ? "缺少期初开仓" : x.issue ? "数量或方向待核对" : "导出末尾未平完";
        const net = x.moneyKnown ? amount(x.gross + x.fees, x.currency) : "金额待核对";
        return `<article class="panel trade-card" data-id="${esc(t.id)}">
          <div class="trade-top"><div><div class="trade-name"><h3>${esc(t.asset)}</h3><span class="tag">${esc(t.direction)}</span><span class="badge">${label}</span></div>
          <div class="trade-date">${esc(t.createdAt)} → ${esc(x.lastAt)} · ${x.orders.length} 次委托执行</div></div>
          <div class="trade-stats"><div><div class="metric-label">${x.complete ? "已平仓净额" : "范围内已实现净额"} · 不含资金费</div><div class="pnl ${x.gross + x.fees < 0 ? "negative" : "positive"}">${net}</div></div></div>
          <p class="privacy">已实现盈亏 ${amount(x.gross,x.currency)} · 手续费 ${amount(x.fees,x.currency)}${x.complete ? "" : " · 范围未闭合，不计入完整交易胜率；不代表当前真实持仓。"}</p>
          ${t.review ? `<p class="privacy">备注 · ${esc(t.review)}</p>` : ""}
          <details class="trade-details"><summary>展开开仓、加减仓与平仓明细</summary><div class="timeline">${x.orders.map(o => `<div class="event"><div>${esc(o['Order Time'])}</div><div><strong>${esc(({ 'Open long':'开多', 'Close long':'平多', 'Open short':'开空', 'Close short':'平空' })[o.Side] || o.Side)}</strong><div>${esc(o['Filled Amount'])} ${esc(o['Amount Unit'])} · 均价 ${amount(o['Avg. Filled Price'],o['Price Unit'])}</div><small>订单 ${esc(o['Order ID'])}</small></div><div>盈亏 ${amount(o.PNL,o['Price Unit'])}<br>费用 ${amount(o.Fee,o['Fee Unit'])}</div></div>`).join("")}</div></details></article>`;
      }
      function detail(label, value) {
        return `<div class="detail-cell"><strong>${label}</strong><div>${
          value ? esc(value) : '<span style="color:#9aa39d">未填写</span>'
        }</div></div>`;
      }
      function reviewMarkup(t) {
        const result = t.psychology?.result || {};
        const calculated = tradeResult(t);
        const skippedOpportunity = t.status === "skipped" && !(t.actions || []).some(a => ["entry", "add"].includes(a.type));
        return `<details class="review-panel" data-review-panel><summary>整笔结果与执行复盘${needsReview(t) ? " · 待补全" : ""}</summary>
          <p class="psych-intro">填写含手续费、资金费等成本的整笔最终净盈亏。这个数会替代流水合计，不会再与减仓 / 平仓盈亏相加。${skippedOpportunity ? "本次未持仓，C 收益固定为 0，保存后保留已跳过状态。" : "保存后标记为已结束。"}</p>
          <form data-review-form="${esc(t.id)}" class="form-grid">
            <label class="field"><span>整笔最终净盈亏 *</span><input name="netPnl" type="number" step="any" required ${skippedOpportunity ? 'readonly value="0"' : `value="${result.netPnl != null ? esc(result.netPnl) : calculated.known ? esc(calculated.pnl) : ""}"`} placeholder="亏损填负数，持平请明确填 0"><small>${result.stale ? "复盘后流水或状态有变，预填的旧净额需要重新核对；确认前不计入结果分析。" : result.netPnl != null ? "已保存的最终净额" : calculated.known ? "已预填流水合计，请核对是否包含所有成本。" : "未填写不会被当作持平。"}</small></label>
            <label class="field"><span>盈亏币种 *</span><input name="currency" required pattern="[A-Za-z0-9]{2,10}" maxlength="10" value="${esc(t.psychology?.decisionCard?.currency || calculated.currency)}" placeholder="如 USDT、USD、BTC"></label>
            ${decisionCards.reviewFields(t)}
            <label class="field"><span>整笔交易实际执行情况 *</span><select name="discipline" required><option value="">结束后重新核对</option>${Object.entries(DISCIPLINES).map(([key, label]) => `<option value="${key}" ${result.discipline === key ? "selected" : ""}>${label}</option>`).join("")}</select><small>从进场、持仓到退出一起核对，和入场时的自我判断分开保存。</small></label>
            <label class="field"><span>当时的行情情况（选填）</span><input name="context" value="${esc(result.context || "")}" placeholder="例如：上涨趋势 / 震荡 / 突发消息"></label>
            <label class="field full"><span>实际偏离了哪些规则？（选填）</span><textarea name="deviation" placeholder="例如：止损往外移、提前止盈、盘中临时加仓">${esc(result.deviation || "")}</textarea></label>
            <label class="field full"><span>这次结果和过程，给我的反馈（选填）</span><textarea name="review" placeholder="例如：这次冲动追涨赚了钱，但没有按规则，下次仍需等待确认。">${esc(t.review || "")}</textarea></label>
            <div class="form-actions field full"><button class="primary" type="submit">${skippedOpportunity ? "保存机会复盘" : t.status === "closed" ? "保存结束复盘" : "结束交易并保存复盘"}</button><span class="psych-intro">${result.reviewedAt ? `上次复盘：${esc(formatTime(result.reviewedAt))}` : "当时的动机和情绪会原样保留。"}</span></div>
          </form></details>`;
      }
      function psychText(p = {}) {
        if (p.recordType === "execution")
          return "OKX 执行历史（事后导入）；源文件不含事前计划和心理状态。";
        const names = {
          urgency: "害怕错过",
          impulse: "先行动后思考",
          relief: "情绪驱动",
          ruleBreak: "偏离规则",
        };
        const checks = Object.keys(names)
          .map((k) => `${names[k]}：${typeof p[k] === "boolean" ? p[k] ? "是" : "否" : "未记录"}`)
          .join("；");
        return [
          p.stage === "after" ? "下单后补记" : p.stage === "before" ? "下单前记录" : "记录时机未填写",
          p.recordedAt ? `记录时间：${formatTime(p.recordedAt)}` : "",
          `下单动机：${quickMotiveLabel(p.quickRecord) || BASES[p.decisionBasis] || "未记录"}`,
          p.entryDiscipline ? `入场规则情况：${DISCIPLINES[p.entryDiscipline] || "未记录"}` : "",
          p.ruleReference ? `对照规则：${p.ruleReference}` : "",
          p.stateNote ? `当时原话：${p.stateNote}` : "",
          p.quickRecord?.rechecked ? "上头时暂停：已离开下单界面，重新核对信号和计划内亏损" : "",
          p.quickRecord?.riskAtStop ? `原止损预计亏损：${p.quickRecord.riskAtStop}` : "",
          p.urgeScore != null ? `冲动评分：${p.urgeScore}/10${p.cooldownRequired ? "；建议暂停 10 分钟" : ""}` : "",
          p.stage !== "after" && p.gates ? `选填开仓检查：${Object.values(p.gates).every(Boolean) ? "全部通过" : "未全部确认"}` : "",
          p.plan?.theoreticalLoss != null ? `理论到 SL：${p.plan.theoreticalLoss} ${p.plan.settlementCurrency}；理论到 TP：${p.plan.theoreticalProfit} ${p.plan.settlementCurrency}；盈亏比 1:${Number(p.plan.rewardRiskRatio).toFixed(2)}` : "",
          p.emotion ? `情绪：${p.emotion}` : "",
          p.trigger ? `触发点：${p.trigger}` : "",
          `心理信号：${checks}`,
          p.skipped ? `跳过/偏离：${p.skipped}` : "",
        ].filter(Boolean).join("\n");
      }
      function formatTime(s) {
        try {
          return new Intl.DateTimeFormat("zh-CN", {
            dateStyle: "medium",
            timeStyle: "short",
          }).format(new Date(s));
        } catch {
          return s || "";
        }
      }
      function localDateTimeValue(value) {
        const date = new Date(value || stamp());
        return new Date(date.getTime() - date.getTimezoneOffset() * 60000)
          .toISOString().slice(0, 16);
      }
      function editEventMarkup(action) {
        const types = ["entry", "add", "reduce", "stop", "take", "exit", "stopped", "mark", "reassess", "cancel", "note"];
        return `<form class="event-edit-form" data-event-edit data-event-id="${esc(action.id)}">
          <label>发生时间<input name="at" type="datetime-local" required value="${localDateTimeValue(action.at)}"></label>
          <label>操作类型<select name="type">${types.map((type) => `<option value="${type}" ${action.type === type ? "selected" : ""}>${actionLabel(type)}</option>`).join("")}</select></label>
          <label class="wide">操作说明<textarea name="note" required>${esc(action.note || "")}</textarea></label>
          <label>本次数量 / 金额<input name="size" value="${esc(action.size || "")}"></label>
          <label>成交 / 观察价格<input name="price" value="${esc(action.price || "")}"></label>
          <label>已实现盈亏 USD<input name="pnl" type="number" step="0.01" value="${action.pnl == null ? "" : esc(action.pnl)}" placeholder="亏损填负数"></label>
          <label>当前浮动盈亏 USD<input name="unrealizedPnl" type="number" step="0.01" value="${action.unrealizedPnl == null ? "" : esc(action.unrealizedPnl)}" placeholder="仅浮动盈亏更新填写"></label>
          <div class="event-edit-actions"><button class="primary" type="submit">保存流水修改</button><button class="secondary" type="button" data-action="cancel-event-edit">取消</button></div>
        </form>`;
      }
      function setTab(id) {
        $$(".tab").forEach((b) =>
          b.classList.toggle("active", b.dataset.tab === id),
        );
        $$(".view").forEach((v) => v.classList.toggle("active", v.id === id));
      }
      function isExecutionRecord(trade) {
        return trade?.psychology?.recordType === "execution" ||
          Boolean(trade?.psychology?.positionHistory || trade?.psychology?.orderExecution) ||
          String(trade?.migrationNote || "").includes("OKX Position History");
      }
      const positionList = $("#position-list");
      function positionPlanFromRow(row) {
        const value = (key) => row.querySelector(`[data-key="${key}"]`)?.value.trim() || "";
        const type = value("contractType");
        const direction = value("direction");
        const entry = Number(value("entryPrice"));
        const stop = Number(value("stopLoss"));
        const target = Number(value("takeProfit"));
        const quantity = Number(value("quantity"));
        const faceValue = type === "spot" ? 1 : Number(value("contractValue"));
        const multiplier = type === "spot" ? 1 : Number(value("contractMultiplier"));
        const currency = value("settlementCurrency") || (type === "inverse" ? "币" : "USDT");
        const validNumbers = [entry, stop, target, quantity, faceValue, multiplier].every(Number.isFinite) &&
          entry > 0 && stop > 0 && target > 0 && quantity > 0 && faceValue > 0 && multiplier > 0;
        const long = direction === "做多";
        const short = direction === "做空";
        if (!validNumbers || (!long && !short)) return { valid: false, type, currency };
        let stopPnl;
        let targetPnl;
        if (type === "inverse") {
          const scale = quantity * faceValue * multiplier;
          stopPnl = long ? scale * (1 / entry - 1 / stop) : scale * (1 / stop - 1 / entry);
          targetPnl = long ? scale * (1 / entry - 1 / target) : scale * (1 / target - 1 / entry);
        } else {
          const scale = quantity * faceValue * multiplier;
          stopPnl = (long ? stop - entry : entry - stop) * scale;
          targetPnl = (long ? target - entry : entry - target) * scale;
        }
        const risk = -stopPnl;
        const reward = targetPnl;
        const correctSide = risk > 0 && reward > 0;
        const cap = Number(value("maxRisk"));
        const withinCap = Number.isFinite(cap) && cap > 0 && risk <= cap;
        return { valid: correctSide, type, currency, risk, reward, rr: correctSide ? reward / risk : null, cap, withinCap };
      }
      function updatePositionEstimate(row) {
        const output = row.querySelector("[data-plan-estimate]");
        if (!output) return;
        const plan = positionPlanFromRow(row);
        if (!plan.valid) {
          output.textContent = "填入方向、进场价、SL、TP、数量和合约规格后计算。";
          output.classList.remove("estimate-warning", "estimate-ready");
          return;
        }
        const format = (value) => Number(value).toLocaleString("zh-CN", { maximumFractionDigits: 8 });
        const capText = plan.withinCap ? "在风险上限内" : "超过或未填写风险上限";
        output.textContent = `到 SL 理论亏损 ${format(plan.risk)} ${plan.currency} · 到 TP 理论盈利 ${format(plan.reward)} ${plan.currency} · 盈亏比 1:${format(plan.rr)} · ${capText}（未计手续费/资金费）`;
        output.classList.toggle("estimate-warning", !plan.withinCap);
        output.classList.toggle("estimate-ready", plan.withinCap);
      }
      function addPosition(values = {}) {
        const row = document.createElement("div");
        row.className = "position-row";
        const planValues = values.psychology?.plan || {};
        row.innerHTML = `<label>品种<input data-key="asset" placeholder="BTC-USDT-SWAP" required value="${esc(values.asset || "")}"></label>
          <label>方向<select data-key="direction"><option value="">选择</option><option>做多</option><option>做空</option><option>观察 / 未决定</option></select></label>
          <details class="position-specs"><summary>价格、仓位与风险计算（选填）</summary><div class="position-specs-grid">
          <label>计划数量<input data-key="quantity" type="number" min="0" step="any" placeholder="币数量 / 合约张数" value="${esc(planValues.quantity ?? "")}"></label>
          <label>进场价<input data-key="entryPrice" inputmode="decimal" placeholder="可选" value="${esc(values.entryPrice || values.entry?.replace("进场价 ", "") || "")}"></label>
          <label>TP<input data-key="takeProfit" inputmode="decimal" placeholder="止盈价" value="${esc(values.takeProfit || values.exitPlan?.replace("止盈价 ", "") || "")}"></label>
          <label>SL<input data-key="stopLoss" inputmode="decimal" placeholder="止损价" value="${esc(values.stopLoss || values.invalidation?.replace("止损价 ", "") || "")}"></label>
          <label>产品类型<select data-key="contractType"><option value="">选择类型</option><option value="linear">线性合约</option><option value="inverse">反向合约</option><option value="spot">现货</option></select></label>
          <label>合约面值<input data-key="contractValue" type="number" min="0" step="any" placeholder="按 OKX 合约规格" value="${esc(planValues.contractValue ?? "")}"></label>
          <label>合约乘数<input data-key="contractMultiplier" type="number" min="0" step="any" placeholder="按 OKX 合约规格" value="${esc(planValues.contractMultiplier ?? "")}"></label>
          <label>结算币<input data-key="settlementCurrency" placeholder="USDT / BTC" value="${esc(planValues.settlementCurrency || "USDT")}"></label>
          <label>单笔风险上限<input data-key="maxRisk" type="number" min="0" step="0.01" placeholder="USDT / 结算币" value="${esc(values.maxRisk ?? "")}"></label>
          <div class="plan-estimate" data-plan-estimate aria-live="polite"></div>
          </div></details>${positionFields}
          <button type="button" class="quiet remove-position" aria-label="删除品种">删除</button>`;
        const direction = values.direction === "long" ? "做多" : values.direction === "short" ? "做空" : values.direction || "";
        row.querySelector('[data-key="direction"]').value = direction;
        row.querySelector('[data-key="contractType"]').value = planValues.contractType || "";
        row.querySelector(".position-specs").open = false;
        fillPositionCheck(row, values.psychology?.openingCheck);
        row.querySelector("[data-position-check]").addEventListener("change", () => updatePositionFields(row));
        row.querySelectorAll("input, select").forEach((input) => {
          input.addEventListener("input", () => updatePositionEstimate(row));
          input.addEventListener("change", () => updatePositionEstimate(row));
        });
        row.querySelector(".remove-position").addEventListener("click", async (event) => {
          if (positionList.children.length > 1 && await confirmTradeDeletion(event.currentTarget, "删除表单里的这个品种及其已填内容？") &&
            row.isConnected && positionList.children.length > 1) row.remove();
        });
        positionList.append(row);
        updatePositionEstimate(row);
        return row;
      }
      $("#add-position").addEventListener("click", () => addPosition());
      function applyEntryStage() {
        const after = $("#trade-form").entryStage.value === "after";
        $("#trade-form").classList.toggle("after-mode", after);
        if (!editingId) $("#save-trade").textContent = after ? "确认已成交，保存持仓记录" : "保存当时状态";
        $("#impulse-title").textContent = after ? "02 · 回想下单当时的状态" : "02 · 我现在为什么想做这笔单？";
        if (after) $("#urge-warning").classList.add("hidden");

      }
      $$('input[name="entryStage"]').forEach((radio) =>
        radio.addEventListener("change", applyEntryStage),
      );
      function resetForm() {
        const form = $("#trade-form");
        if (form && $("#trade-form-home") && form.parentElement !== $("#trade-form-home"))
          $("#trade-form-home").append(form);
        $("#edit-modal").classList.add("hidden");
        $("#edit-modal").setAttribute("aria-hidden", "true");
        editingId = null;
        decisionCards.reset();
        $("#unknown-stage-option").classList.add("hidden");
        form.reset();
        $("#form-errors").classList.add("hidden");
        $$(".field-invalid, .check-invalid").forEach((el) => el.classList.remove("field-invalid", "check-invalid"));
        $("#trade-form").classList.remove("editing-mode");
        journalDates.trade = today();
        positionList.innerHTML = "";
        addPosition();
        $("#form-title").textContent = "记下此刻的自己";
        $("#form-mode-title").textContent = "新建模式";
        $("#form-mode-description").textContent = "提交后会创建一条新的交易记录。";
        $("#save-trade").textContent = "保存当时状态";
        $("#cancel-edit").classList.add("hidden");
        applyEntryStage();
      }
      function startEdit(t) {
        editingId = t.id;
        $("#edit-modal-content").append($("#trade-form"));
        $("#edit-modal").classList.remove("hidden");
        $("#edit-modal").setAttribute("aria-hidden", "false");
        $("#trade-form").classList.add("editing-mode");
        const f = $("#trade-form");
        journalDates.trade = t.date || "";
        f.timeframe.value = t.timeframe || "";
        f.thesis.value = t.thesis || "";
        positionList.innerHTML = "";
        addPosition(t);
        f.entryStage.value = t.psychology?.stage || "unknown";
        $("#unknown-stage-option").classList.toggle("hidden", ["before", "after"].includes(t.psychology?.stage));
        applyEntryStage();
        f.urgency.checked = !!t.psychology?.urgency;
        f.impulse.checked = !!t.psychology?.impulse;
        f.relief.checked = !!t.psychology?.relief;
        f.ruleBreak.checked = !!t.psychology?.ruleBreak;
        f.urgeScore.value = t.psychology?.urgeScore == null ? "" : String(t.psychology.urgeScore);
        $("#urge-warning").classList.toggle("hidden", Number(f.urgeScore.value) < 7);
        f.emotion.value = t.psychology?.emotion || "";
        f.decisionBasis.value = t.psychology?.decisionBasis || "unknown";
        f.entryDiscipline.value = t.psychology?.entryDiscipline || "unknown";
        f.ruleReference.value = t.psychology?.ruleReference || "";
        f.stateNote.value = t.psychology?.stateNote || "";
        f.trigger.value = t.psychology?.trigger || "";
        f.skipped.value = t.psychology?.skipped || "";
        f.gateSetup.checked = !!t.psychology?.gates?.setup;
        f.gateInvalidation.checked = !!t.psychology?.gates?.invalidation;
        f.gateRisk.checked = !!t.psychology?.gates?.risk;
        f.gateAccept.checked = !!t.psychology?.gates?.accept;
        decisionCards.edit(t);
        $("#form-title").textContent = "编辑当时状态";
        $("#form-mode-title").textContent = "编辑模式 · 不会新建交易";
        $("#form-mode-description").textContent = `正在修改「${t.asset || "未命名标的"}」的已有记录。保存只会更新这条记录，原有操作流水会保留。`;
        $("#save-trade").textContent = "保存修改到这条记录";
        $("#cancel-edit").classList.remove("hidden");
        $("#close-edit-modal").focus();
      }
      $("#trade-form").addEventListener("submit", (e) => {
        e.preventDefault();
        const f = e.currentTarget;
        const entryStage = f.entryStage.value;
        const urgeScore = f.urgeScore.value === "" ? null : Number(f.urgeScore.value);
        const gates = {
          setup: f.gateSetup.checked,
          invalidation: f.gateInvalidation.checked,
          risk: f.gateRisk.checked,
          accept: f.gateAccept.checked && !(entryStage === "before" && urgeScore >= 7),
        };
        const original = trades.find(t => t.id === editingId);
        const hasCard = !editingId || !!original?.psychology?.decisionCard || !!f.actualDecision.value;
        const missing = hasCard ? decisionCards.validate() : [];
        let firstMissing = null;
        $("#form-errors").classList.add("hidden");
        $$(".field-invalid, .check-invalid").forEach((el) => el.classList.remove("field-invalid", "check-invalid"));
        if (!journalDates.trade) {
          missing.push("交易日期 / 计划日期");
          firstMissing ||= $("#trade-date");
          $("#trade-date").classList.add("field-invalid");
        }
        if (entryStage === "before" && urgeScore == null && !editingId) {
          missing.push("当时的冲动强度（0–10）");
          firstMissing ||= f.urgeScore;
          f.urgeScore.classList.add("field-invalid");
        }
        for (const [name, label] of [["decisionBasis", "主要下单动机"], ["emotion", "当时的情绪"], ["entryDiscipline", "入场规则情况"]]) {
          if (!f.elements.namedItem(name).value) {
            missing.push(label);
            firstMissing ||= f.elements.namedItem(name);
            f.elements.namedItem(name).classList.add("field-invalid");
          }
        }
        const rows = [...positionList.querySelectorAll(".position-row")];
        rows.forEach((row, index) => {
          const assetInput = row.querySelector('[data-key="asset"]');
          if (!assetInput.value.trim()) {
            missing.push(rows.length > 1 ? `第 ${index + 1} 个品种` : "品种");
            firstMissing ||= assetInput;
            assetInput.classList.add("field-invalid");
          }
        });
        const riskWithinCaps = rows.every((row) => {
          const plan = positionPlanFromRow(row);
          return plan.valid && plan.withinCap;
        });
        if (entryStage === "before") gates.risk = gates.risk && riskWithinCaps;
        if (missing.length) {
          const list = $("#form-error-list");
          list.replaceChildren(...missing.map((item) => {
            const li = document.createElement("li");
            li.textContent = item;
            return li;
          }));
          $("#form-errors").classList.remove("hidden");
          $("#form-status").textContent = "尚未保存，请补全下面列出的内容。";
          firstMissing?.scrollIntoView({ behavior: "smooth", block: "center" });
          return;
        }
        const shared = {
          date: journalDates.trade,
          timeframe: f.timeframe.value.trim(),
          thesis: f.thesis.value.trim(),
          psychology: {
            ...trades.find((x) => x.id === editingId)?.psychology,
            opportunitySkipped: editingId ? !!trades.find(x => x.id === editingId)?.psychology?.opportunitySkipped : f.actualDecision.value === "skip",
            decisionCard: hasCard ? decisionCards.capture(entryStage) : null,
            stage: entryStage,
            gates,
            gateOutcome: entryStage === "before" ? (Object.values(gates).every(Boolean) ? "passed" : "not-checked") : "after-entry",
            decisionBasis: f.decisionBasis.value,
            entryDiscipline: f.entryDiscipline.value,
            ruleReference: f.ruleReference.value.trim(),
            stateNote: f.stateNote.value.trim(),
            recordedAt: trades.find((x) => x.id === editingId)?.psychology?.recordedAt || stamp(),
            urgency: f.urgency.checked || f.decisionBasis.value === "fomo" ? true : null,
            urgeScore,
            cooldownRequired: entryStage === "before" && urgeScore >= 7,
            impulse: f.impulse.checked ? true : null,
            relief: f.relief.checked ? true : null,
            ruleBreak: f.ruleBreak.checked || ["partial", "broken"].includes(f.entryDiscipline.value) ? true : null,
            emotion: f.emotion.value,
            trigger: f.trigger.value.trim(),
            skipped: f.skipped.value.trim(),
          },
        };
        const previousCard = original?.psychology?.decisionCard;
        const card = shared.psychology.decisionCard;
        if (previousCard && card) {
          card.capturedAt = previousCard.capturedAt;
          if (JSON.stringify(previousCard) !== JSON.stringify(card)) {
            shared.psychology.originalDecisionCard ||= structuredClone(previousCard);
            if (shared.psychology.result) shared.psychology.result = {...shared.psychology.result, comparisonConfirmed: false};
          }
        }
        const items = rows.map((row) => {
          const value = (key) => row.querySelector(`[data-key="${key}"]`).value.trim();
          const entryPrice = value("entryPrice");
          const takeProfit = value("takeProfit");
          const stopLoss = value("stopLoss");
          const contractType = value("contractType");
          const quantity = value("quantity");
          const plan = positionPlanFromRow(row);
          const check = entryStage === "after" ? readPositionCheck(row) : null;
          return { ...shared, asset: value("asset"), direction: value("direction"), size: quantity ? `${quantity} ${contractType === "spot" ? "units" : "contracts"}` : "",
            entry: entryPrice ? `进场价 ${entryPrice}` : "",
            invalidation: stopLoss ? `止损价 ${stopLoss}` : "",
            exitPlan: takeProfit ? `止盈价 ${takeProfit}` : "",
            maxRisk: value("maxRisk") === "" ? null : Number(value("maxRisk")),
            psychology: {
              ...shared.psychology,
              openingCheck: entryStage === "after" ? (check && {...check, at: original?.psychology?.openingCheck?.at || stamp()}) : shared.psychology.openingCheck,
              plan: {
                contractType,
                quantity: quantity === "" ? null : Number(quantity),
                contractValue: value("contractValue") === "" ? null : Number(value("contractValue")),
                contractMultiplier: value("contractMultiplier") === "" ? null : Number(value("contractMultiplier")),
                settlementCurrency: value("settlementCurrency"),
                theoreticalLoss: plan.valid ? plan.risk : null,
                theoreticalProfit: plan.valid ? plan.reward : null,
                rewardRiskRatio: plan.valid ? plan.rr : null,
                riskWithinCap: plan.valid && plan.withinCap,
              },
            },
          };
        }).filter((item) => item.asset);
        if (!items.length) return;
        const isNew = !editingId;
        const savedTrades = [];
        if (editingId) {
          const saved = trades.find((x) => x.id === editingId);
          if (saved) {
            if (card && previousCard?.actual !== card.actual && ["planned", "skipped"].includes(saved.status) && !saved.actions?.length) {
              saved.status = card.actual === "skip" ? "skipped" : "planned";
              items[0].psychology.opportunitySkipped = saved.status === "skipped";
            }
            Object.assign(saved, items[0], { updatedAt: stamp() });
            savedTrades.push(saved);
          }
          $("#form-status").textContent = "当时状态已更新，原有操作流水和结束复盘保留。";
        } else {
          const alreadyEntered = entryStage === "after";
          for (const item of items) {
            const saved = { ...item, id: id(), createdAt: stamp(), status: item.psychology.decisionCard?.actual === "skip" ? "skipped" : alreadyEntered ? "open" : "planned", actions: [], review: "" };
            if (alreadyEntered && saved.status !== "skipped") saved.actions.push({
              id: id(), at: stamp(), type: "entry",
              note: `先下单后补记。情绪：${item.psychology.emotion || "未记录"}；${item.psychology.skipped || "未填写跳过项"}`,
              pnl: null,
            });
            trades.unshift(saved); savedTrades.push(saved);
          }
          $("#form-status").textContent = alreadyEntered
            ? `已保存 ${savedTrades.length} 条持仓记录，并标记为下单后补记。`
            : `已保存 ${savedTrades.length} 条心理记录，可在「决策复盘」回看。`;
        }
        if (persist()) {
          render();
          resetForm();
          quickRecord.notifySaved(isNew ? "保存成功 · " + savedTrades.length + " 条记录" : "修改已保存");
          if (cloudUser && savedTrades.length)
            Promise.all(savedTrades.map(async (saved) => {
              await cloudWriteTrade(saved, isNew);
              if (isNew) for (const action of saved.actions) await cloudWriteAction(saved, action);
            }))
              .then(() => cloudMessage("当时状态已保存并同步到云端。"))
              .catch(cloudReport);
          setTimeout(() => ($("#form-status").textContent = ""), 3500);
        }
      });
      $("#cancel-edit").addEventListener("click", resetForm);
      $("#close-edit-modal").addEventListener("click", resetForm);
      $("#edit-modal").addEventListener("click", (event) => {
        if (event.target.id === "edit-modal") resetForm();
      });
      document.addEventListener("keydown", (event) => {
        if (event.key === "Escape" && editingId) resetForm();
      });
      $("#trade-form").addEventListener("reset", () =>
        setTimeout(() => {
          if (!editingId) journalDates.trade = today();
          $("#urge-warning").classList.add("hidden");
          applyEntryStage();
        }, 0),
      );
      $("#trade-form").urgeScore.addEventListener("change", (event) => {
        $("#urge-warning").classList.toggle("hidden", Number(event.target.value) < 7);
      });
      async function confirmTradeDeletion(button, message, confirmText) {
        if (button.disabled) return false;
        button.disabled = true;
        const account = cloudUser?.id;
        try {
          return await confirmDeletion(message, confirmText) && cloudUser?.id === account;
        } finally {
          button.disabled = false;
        }
      }
      document.addEventListener("click", async (e) => {
        const tab = e.target.closest("[data-tab]");
        if (tab) {
          setTab(tab.dataset.tab);
          return;
        }
        const btn = e.target.closest("[data-action]");
        if (!btn) return;
        const card = btn.closest("[data-id]");
        if (!card) return;
        const t = trades.find((x) => x.id === card.dataset.id);
        if (!t) return;
        if (btn.dataset.action === "review") {
          const panel = card.querySelector("[data-review-panel]");
          panel.open = true;
          panel.scrollIntoView({ behavior: "smooth", block: "nearest" });
          panel.querySelector("input").focus({ preventScroll: true });
        }
        if (btn.dataset.action === "position-check") quickRecord.openPositionCheck(t);
        if (btn.dataset.action === "edit-decision-check") {
          setTab("new-view");
          decisionCheck.openEdit(t);
        }
        if (btn.dataset.action === "edit-decision-backfill") openBackfill(t);
        if (btn.dataset.action === "edit-exit-adjustments") openAdjustments(t);
        if (btn.dataset.action === "undo-entry" && confirmedEntry(t)) {
          if (!(await confirmTradeDeletion(btn, "撤销这次进场确认并删除对应的操作流水？", "确认撤销"))) return;
          const current = trades.find(item => item.id === t.id);
          if (!current || !confirmedEntry(current)) return;
          const next = structuredClone(current);
          const previous = next.psychology.entryPreviousStatus || (next.psychology.quickRecord?.decision === "skipped" || next.psychology.decisionCard?.actual === "skip" ? "skipped" : "planned");
          const action = next.actions.pop();
          next.status = previous;
          next.psychology.opportunitySkipped = previous === "skipped";
          delete next.psychology.entryPreviousStatus;
          delete next.psychology.openingCheck;
          next.updatedAt = stamp();
          saveQuickTrade(next, current, {removed: action.id});
        }
        if (btn.dataset.action === "edit") {
          if (t.psychology?.quickRecord) quickRecord.openEdit(t);
          else startEdit(t);
        }
        if (btn.dataset.action === "edit-event") {
          const action = t.actions.find((item) => item.id === btn.dataset.eventId);
          const row = btn.closest(".event");
          if (action && row) row.innerHTML = editEventMarkup(action);
        }
        if (btn.dataset.action === "cancel-event-edit") render();
        if (btn.dataset.action === "delete") {
          if (!(await confirmTradeDeletion(btn, `删除 ${t.asset} 的整笔记录及其操作流水？此操作无法撤销。`)) ||
            !trades.some(trade => trade.id === t.id)) return;
          const previous = trades;
          trades = trades.filter((x) => x.id !== t.id);
          if (!persist()) {
            trades = previous;
            quickRecord.notifySaved("删除失败，请重试。");
            return;
          }
          render();
          if (cloudUser)
            cloudDb
              .from("trade_records")
              .delete()
              .eq("id", t.id)
              .then(requireCloud)
              .then(() => cloudMessage("云端记录已删除。"))
              .catch(cloudReport);
        }
        if (btn.dataset.action === "remove-event") {
          if (!(await confirmTradeDeletion(btn, "删除这条操作及其盈亏记录？"))) return;
          const eventId = btn.dataset.eventId;
          const current = trades.find(item => item.id === t.id);
          const removedAction = current?.actions.find(a => a.id === eventId);
          if (!removedAction) return;
          const next = structuredClone(current);
          invalidateReview(next, removedAction.type, removedAction.pnl);
          next.actions = next.actions.filter(a => a.id !== eventId);
          next.updatedAt = stamp();
          if (!saveQuickTrade(next, current, {removed: eventId})) quickRecord.notifySaved("删除失败，请重试。");
        }
      });
      document.addEventListener("change", (e) => {
        if (e.target.matches('[data-process-review] [name=expectedResult]')) {
          e.target.form.elements.expectedAmount.disabled = !e.target.value;
        }
        const actionType = e.target.closest('[data-action-form] [name="type"]');
        if (actionType) {
          const prompt = actionType.form.querySelector("[data-action-guidance]");
          prompt.textContent = actionType.value === "add" ? positionGuidance("", "add")
            : actionType.value === "stop" ? "对照原定止损。这次调整由哪个价格或信号触发？如果是想多等一次反弹，重新核对调整后的预计亏损。" : "";
        }
        const statusSelect = e.target.closest("[data-status-for]");
        if (!statusSelect) return;
        const trade = trades.find((item) => item.id === statusSelect.dataset.statusFor);
        if (!trade) return;
        if (statusSelect.value === "open" && ["planned", "skipped"].includes(trade.status)) {
          statusSelect.value = trade.status;
          quickRecord.openPositionCheck(trade);
          return;
        }
        if (statusSelect.value === "skipped" && (trade.actions || []).some(a => ["entry", "add"].includes(a.type))) {
          alert("这笔已有进场流水，不能当作未持仓跳过。请使用已结束 / 已取消状态。"); render(); return;
        }
        trade.status = statusSelect.value;
        trade.psychology ||= {};
        trade.psychology.opportunitySkipped = trade.status === "skipped";
        if (trade.status !== "closed") invalidateReview(trade, "status");
        trade.updatedAt = stamp();
        if (persist()) {
          render();
          if (cloudUser)
            cloudDb.from("trade_records")
              .update({ status: trade.status === "skipped" ? "cancelled" : trade.status, psychology: trade.psychology || {}, updated_at: trade.updatedAt })
              .eq("id", trade.id)
              .then(requireCloud)
              .then(() => cloudMessage("记录状态已修改并同步到云端。"))
              .catch(cloudReport);
        }
      });
      document.addEventListener("submit", (e) => {
        const processForm = e.target.closest("[data-process-review]");
        if (processForm) {
          e.preventDefault();
          const t = trades.find(item => item.id === processForm.dataset.processReview);
          if (!t?.psychology?.decisionCheck || !processForm.reportValidity()) return;
          const fields = Object.fromEntries(new FormData(processForm));
          if (!saveDecisionReview(fields, t)) quickRecord.notifySaved("保存失败，请重试。");
          return;
        }
        const reviewForm = e.target.closest("[data-review-form]");
        if (reviewForm) {
          e.preventDefault();
          if (!reviewForm.reportValidity()) return;
          const t = trades.find(x => x.id === reviewForm.dataset.reviewForm);
          if (!t) return;
          const fd = new FormData(reviewForm);
          const skipOpportunity = t.status === "skipped" && !(t.actions || []).some(a => ["entry", "add"].includes(a.type));
          const netPnl = skipOpportunity ? 0 : Number(fd.get("netPnl"));
          const discipline = String(fd.get("discipline"));
          if (String(fd.get("netPnl")).trim() === "" || !Number.isFinite(netPnl) || !Object.hasOwn(DISCIPLINES, discipline)) return;
          t.psychology = { ...t.psychology, result: {
            ...t.psychology?.result,
            ...decisionCards.comparisonData(fd, t),
            stale: false,
            netPnl,
            currency: String(fd.get("currency")).trim().toUpperCase(),
            discipline,
            context: String(fd.get("context")).trim(),
            deviation: String(fd.get("deviation")).trim(),
            reviewedAt: stamp(),
          } };
          t.review = String(fd.get("review")).trim();
          t.status = skipOpportunity ? "skipped" : "closed";
          t.updatedAt = stamp();
          if (persist()) {
            render();
            quickRecord.notifySaved("复盘已保存 · " + t.asset);
            if (cloudUser) cloudWriteTrade(t).then(() => cloudMessage("整笔结果与执行复盘已同步。" )).catch(cloudReport);
          }
          return;
        }
        const editForm = e.target.closest("[data-event-edit]");
        if (editForm) {
          e.preventDefault();
          const card = editForm.closest("[data-id]");
          const t = trades.find((x) => x.id === card?.dataset.id);
          const action = t?.actions.find((item) => item.id === editForm.dataset.eventId);
          if (!t || !action) return;
          const fd = new FormData(editForm);
          const date = new Date(String(fd.get("at")));
          if (Number.isNaN(date.getTime())) return;
          invalidateReview(t, action.type, action.pnl);
          invalidateReview(t, String(fd.get("type")), fd.get("pnl"));
          action.at = date.toISOString();
          action.type = String(fd.get("type"));
          action.note = String(fd.get("note")).trim();
          action.size = String(fd.get("size") || "").trim();
          action.price = String(fd.get("price") || "").trim();
          const rawPnl = String(fd.get("pnl")).trim();
          action.pnl = action.type === "mark" || rawPnl === "" ? null : Number(rawPnl);
          const rawUnrealized = String(fd.get("unrealizedPnl")).trim();
          action.unrealizedPnl = rawUnrealized === "" ? null : Number(rawUnrealized);
          t.updatedAt = stamp();
          if (persist()) {
            render();
            if (cloudUser)
              cloudUpdateAction(t, action)
                .then(() => cloudMessage("操作流水已修改并同步到云端。"))
                .catch(cloudReport);
          }
          return;
        }
        const form = e.target.closest("[data-action-form]");
        if (!form) return;
        e.preventDefault();
        const t = trades.find((x) => x.id === form.dataset.actionForm);
        if (!t) return;
        const fd = new FormData(form);
        const type = String(fd.get("type"));
        const raw = String(fd.get("pnl")).trim();
        const ev = {
          id: id(),
          at: stamp(),
          type,
          note: String(fd.get("note")).trim(),
          size: String(fd.get("size") || "").trim(),
          price: String(fd.get("price") || "").trim(),
          pnl: type === "mark" || raw === "" ? null : Number(raw),
          unrealizedPnl: String(fd.get("unrealizedPnl")).trim() === "" ? null : Number(fd.get("unrealizedPnl")),
        };
        if (["entry", "add"].includes(type) && ["planned", "skipped"].includes(t.status)) {
          quickRecord.openPositionCheck(t, ev);
          return;
        }
        t.actions.push(ev);
        invalidateReview(t, ev.type, ev.pnl);
        t.updatedAt = stamp();
        if (type === "entry" || type === "add") { t.status = "open"; t.psychology.opportunitySkipped = false; }
        if (type === "exit" || type === "stopped") t.status = "closed";
        if (type === "cancel") t.status = "cancelled";
        if (persist()) {
          render();
          if (cloudUser)
            cloudWriteAction(t, ev)
              .then(() => cloudMessage("后续操作已同步到云端。"))
              .catch(cloudReport);
        }
      });
      $("#search").addEventListener("input", renderHistory);
      ["status-filter", "sort-filter", "review-filter"].forEach(id =>
        $("#" + id).addEventListener("change", renderHistory),
      );
      $("#execution-search").addEventListener("input", renderExecutions);
      ["execution-type-filter", "execution-status-filter", "execution-sort-filter"].forEach(id =>
        $("#" + id).addEventListener("change", renderExecutions),
      );
      ["analysis-stage", "analysis-currency", "analysis-dimension"].forEach(id =>
        $("#" + id).addEventListener("change", renderAnalysis),
      );
      watch(() => [journalDates.from, journalDates.to], renderAnalysis);
      watch(() => [journalDates.historyFrom, journalDates.historyTo], renderHistory);
      watch(() => [journalDates.executionFrom, journalDates.executionTo], renderExecutions);
      $("#analysis-reset").addEventListener("click", () => {
        Object.assign(journalDates, recentDateRange({ months: 1 }));
        $("#analysis-stage").value = "before";
        $("#analysis-currency").value = "all";
        renderAnalysis();
      });
      $("#export-btn").addEventListener("click", () => {
        const blob = new Blob(
          [
            JSON.stringify(
              {
                schema: "investing-psychology-journal-v2",
                exportedAt: stamp(),
                trades,
              },
              null,
              2,
            ),
          ],
          { type: "application/json;charset=utf-8" },
        );
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = `交易日志备份-${today()}.json`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      });
      $("#import-btn").addEventListener("click", () =>
        $("#import-file").click(),
      );
      function showExecutions(type, from = "", to = "") {
        journalDates.executionFrom = from;
        journalDates.executionTo = to;
        $("#execution-type-filter").value = type;
        $("#execution-status-filter").value = "all";
        $("#execution-search").value = "";
        setTab("orders-view");
        renderExecutions();
      }
      $("#view-position-history").addEventListener("click", e => {
        const { from, to } = e.currentTarget.dataset;
        showExecutions("execution", from, to);
        const details = $("#execution-details");
        details.open = true;
        $("#execution-history").scrollIntoView({block: "start"});
      });
      async function importPositions(tables) {
        const message = $("#position-import-status");
        try {
          const batches = tables.map(parsePositionTable);
          const old = trades;
          trades = mergePositionCsv(old, batches.flat());
          const previous = new Map(old.map(t => [t.id, t]));
          const changed = trades.filter(t => previous.get(t.id) !== t);
          if (changed.length && !persist()) { trades = old; throw new Error("本机空间不足，未保存本次导入"); }
          const added = trades.length - old.length;
          const read = batches.reduce((total, rows) => total + rows.length, 0);
          message.textContent = `已读取仓位历史 ${read} 行，新增 ${added} 条，更新 ${changed.length - added} 条。${read && !changed.length ? "本机已有相同或更新的仓位记录。" : ""}`;
          showExecutions("position");
          if (cloudUser) await syncExecutions();
        } catch (err) { message.textContent = "导入失败：" + err.message; }
      }
      async function readImportTables(files) {
        const account = cloudUser?.id;
        const tables = await Promise.all(files.map(async file => readOkxTable(await file.text())));
        if (cloudUser?.id !== account) throw new Error("账户已切换，请重新选择文件");
        return tables;
      }
      $("#position-csv").addEventListener("change", async e => {
        const files = Array.from(e.target.files || []);
        e.target.value = "";
        if (!files.length) return;
        try { await importPositions(await readImportTables(files)); }
        catch (error) { $("#position-import-status").textContent = "导入失败：" + error.message; }
      });
      async function importFile(e) {
        const file = e.target.files?.[0];
        if (!file) return;
        const fromOrders = e.target.id === "order-import-file";
        const status = $("#order-import-status");
        try {
          if (/\.csv$/i.test(file.name)) {
            const [table] = await readImportTables([file]);
            if (table.headers.includes("Position Create Time")) {
              setTab("orders-view");
              await importPositions([table]);
              return;
            }
            const batch = parseOrderTable(table);
            const saved = localStorage.getItem(ORDER_HISTORY_KEY);
            const previous = saved ? validateOrderHistory(JSON.parse(saved)) : null;
            const { data, added, updated } = mergeOrderCsv(previous, batch);
            if (added || updated) importOrderHistory(data);
            const kind = batch.isFill ? "成交" : "委托";
            status.textContent = `已读取${kind} ${batch.records.length} 行，新增 ${added} 条，更新 ${updated} 条。`;
            setTab("orders-view");
            return;
          }
          const data = JSON.parse((await file.text()).replace(/^\uFEFF/, ""));
          if (fromOrders || data?.schema === ORDER_HISTORY_KEY) {
            importOrderHistory(data);
            status.textContent = `已导入委托成交 JSON，共 ${data.orders.length} 条委托。`;
            setTab("orders-view");
            return;
          }
          const incoming = Array.isArray(data) ? data : data.trades;
          if (!Array.isArray(incoming)) throw new Error("备份格式不正确");
          const existing = new Map(trades.filter((t) => t?.id).map((t) => [t.id, t]));
          const fresh = incoming.filter((t) => t && t.id && !existing.has(t.id));
          const missingActions = incoming.flatMap((t) => {
            if (!t?.id || !existing.has(t.id) || !Array.isArray(t.actions)) return [];
            const knownActionIds = new Set((existing.get(t.id).actions || []).map((a) => a.id));
            return t.actions
              .filter((a) => a?.id && !knownActionIds.has(a.id))
              .map((action) => ({ trade: t, action }));
          });
          if (!fresh.length && !missingActions.length) {
            alert("备份中没有新的记录。");
            return;
          }

          if (cloudUser) {
            const button = $("#import-btn");
            button.disabled = true;
            cloudMessage("正在导入记录并同步到 CloudBase…");
            let writtenTrades = 0;
            let writtenActions = 0;
            try {
              for (const t of fresh) {
                const normalized = {
                  ...t,
                  actions: Array.isArray(t.actions) ? t.actions : [],
                };
                await cloudWriteTrade(normalized, true);
                writtenTrades++;
                for (const action of normalized.actions) {
                  await cloudWriteAction(normalized, action);
                  writtenActions++;
                }
              }
              for (const { trade, action } of missingActions) {
                await cloudWriteAction(existing.get(trade.id), action);
                writtenActions++;
              }
              if (fresh.some(isExecutionRecord)) $("#execution-type-filter").value = "execution";
              await cloudLoad();
              alert(`已同步到 CloudBase：新增 ${fresh.length} 条记录，补齐 ${missingActions.length} 条操作流水。`);
            } catch (err) {
              try { await cloudLoad(); } catch {}
              cloudMessage(`导入中断：已写入 ${writtenTrades} 条新记录和 ${writtenActions} 条流水；可再次导入同一备份补齐。`);
              alert(`云端同步未完成：${err.message}\n已写入 ${writtenTrades} 条新记录和 ${writtenActions} 条操作流水。再次导入同一备份可补齐未完成部分。`);
            } finally {
              button.disabled = false;
            }
            return;
          }

          const additionsByTrade = new Map();
          for (const { trade, action } of missingActions) {
            const additions = additionsByTrade.get(trade.id) || [];
            additions.push(action);
            additionsByTrade.set(trade.id, additions);
          }
          trades = [
            ...fresh,
            ...trades.map((trade) => {
              const additions = additionsByTrade.get(trade.id);
              return additions
                ? { ...trade, actions: [...(trade.actions || []), ...additions] }
                : trade;
            }),
          ];
          if (fresh.some(isExecutionRecord)) $("#execution-type-filter").value = "execution";
          if (persist()) {
            render();
            alert(`已导入到当前浏览器：新增 ${fresh.length} 条记录，补齐 ${missingActions.length} 条操作流水。登录 CloudBase 后请再次导入同一备份以同步到云端。`);
          }
        } catch (err) {
          if (fromOrders) status.textContent = "导入失败：" + err.message;
          else alert("导入失败：" + err.message);
        } finally {
          e.target.value = "";
        }
      }
      $("#import-file").addEventListener("change", importFile);
      $("#order-import-file").addEventListener("change", importFile);
      $("#clear-journal").addEventListener("click", async () => {
        if (!cloudUser) {
          alert("请先登录云端账号，再清空浏览器和云端复盘记录。");
          return;
        }
        const button = $("#clear-journal");
        if (!(await confirmTradeDeletion(button, "永久清空当前账号云端和当前浏览器的交易日志、复盘、操作流水及已导入的 OKX 仓位记录？此操作无法撤销。原始委托与成交数据会保留。", "确认清空"))) return;
        button.disabled = true;
        try {
          // Fetch the current account's IDs, independent of visible filters.
          const records = requireCloud(await cloudDb.from("trade_records").select("id")) || [];
          for (const record of records) {
            requireCloud(await cloudDb.from("trade_actions").delete().eq("trade_id", record.id));
            requireCloud(await cloudDb.from("trade_records").delete().eq("id", record.id));
          }
          const remaining = requireCloud(await cloudDb.from("trade_records").select("id")) || [];
          const remainingActions = requireCloud(await cloudDb.from("trade_actions").select("id")) || [];
          if (remaining.length || remainingActions.length) throw new Error("云端仍有记录或流水，请重试清空");
          localStorage.setItem(STORE, "[]");
          localStorage.removeItem(LEGACY);
          localSnapshot = [];
          trades = [];
          editingId = null;
          render();
          cloudMessage("浏览器和云端交易与复盘记录及流水已全部清空；OKX 委托与成交数据已保留。");
        } catch (error) {
          try { await cloudLoad(); } catch {}
          cloudMessage("清空未完成，可能已有部分记录删除，请重试：" + error.message);
        } finally { button.disabled = false; }
      });
      $("#cloud-login").addEventListener("click", cloudLogin);
      $("#cloud-register").addEventListener("click", cloudRegister);
      $("#cloud-password").addEventListener("keydown", (e) => {
        if (e.key === "Enter") cloudLogin();
      });
      $("#cloud-import-local").addEventListener("click", cloudImportLocal);
      $("#cloud-logout").addEventListener("click", async () => {
        try {
          const result = await cloudAuth.signOut();
          if (result?.error) throw result.error;
          cloudUser = null;
          trades = structuredClone(localSnapshot);
          mergeSavedOrders();
          persist();
          render();
          $("#cloud-user-controls").classList.add("hidden");
          $("#cloud-login-controls").classList.remove("hidden");
          cloudMessage("已退出云端账户；本机原有记录仍保留。");
        } catch (error) {
          cloudReport(error);
        }
      });
      window.addEventListener(ORDER_HISTORY_EVENT, () => {
        mergeSavedOrders();
        persist();
        $("#execution-type-filter").value = "execution";
        renderExecutions();
        syncExecutions();
      });
      mergeSavedOrders();
      persist();
      if (trades.some(t => !isExecutionRecord(t))) $("#analysis-stage").value = "all";
      journalDates.trade = today();
      addPosition();
      render();
      cloudInit();
    });
}
