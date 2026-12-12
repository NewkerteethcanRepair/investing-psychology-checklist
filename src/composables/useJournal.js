import { mountQuickRecord, quickMotiveLabel } from "./quickRecord";
import { journalDrafts, executionChoices } from "./journalDrafts.mjs";
import { exitPlanFields, mountDecisionCheck, positionButtons, decisionReviewMarkup, legacyExitActions, newBackfillActions, outcomes, positionRecordEditorMarkup, positionRecordMarkup, processSummaryMarkup, reviewReconciliationMarkup } from "./decisionCheck";
import { biasFieldsMarkup, readBiasTags } from "./reviewBiases";
import { canAttachPositionReview, changesPosition, groupPositionReviews, listParentTrades, parentTradeId, positionRecordDetails } from "./positionReviews.mjs";
import { exitAdjustmentsMarkup } from "./exitAdjustments";
import { confirmCancel, confirmClearJournal, confirmDeletion, confirmSave } from "./journalDialogs";
import { canRecordExit, readExpectedPnl, rememberInitialAmounts, tradeDirections } from "./reconciliationReturns.mjs";
import { updateExitReview } from "./exitReview.mjs";
import { parsePositionTable, mergePositionCsv } from "./okxPositions.mjs";
import { readOkxTable } from "./okxCsv.mjs";
import { parseOrderTable, mergeOrderCsv } from "./okxOrderCsv.mjs";
import { positionCheckText, positionFields, readPositionCheck, fillPositionCheck, updatePositionFields } from "./positionCheck.mjs";
import { buildOrderExecutions, executionId, mergeOrderExecutions } from "./orderExecutions.mjs";
import { ORDER_HISTORY_KEY, validateOrderHistory, orderHistoryFromTrades } from "./orderHistory.mjs";
import { journalDates, recentDateRange } from "./journalDates";
import { onMounted, watch } from "vue";
import { initDecisionCards } from "./decisionCards.mjs";
import { analyzeTrades, BASES, DISCIPLINES, basisOf, disciplineOf, tradeResult } from "./journalAnalysis.mjs";

export default function useJournal(backfillEditor, adjustmentEditor, archiveEditor) {
  onMounted(() => {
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
      let trades = [];
      let orderHistory = null;
      let ruleTemplates = [];
      let editingId = null;
      let archivedEditingId = null;
      let cloudKnownIds = new Set();
      let cloudReady = false;
      let writingCloud = false;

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
      let refreshSession = null;
      let cloudUser = null;
      let pendingVerification = null;
      function cloudMessage(message) {
        $("#cloud-status").textContent = message;
      }
      function cloudReport(error) {
        cloudMessage("云端操作失败：" + (error?.message || error));
      }
      function requireCloud(result) {
        if (result?.error) throw result.error;
        return result?.data;
      }
      function readCloudSession() {
        try {
          const saved = JSON.parse(localStorage.getItem(CLOUD_SESSION_KEY));
          if (typeof saved?.access_token === "string" && typeof saved.user?.id === "string" && saved.user.id) return saved;
        } catch {
          // A blocked or invalid session entry should not prevent sign-in.
        }
        return null;
      }
      function saveCloudSession(tokens, user) {
        cloudSession = {
          access_token: tokens.access_token,
          refresh_token: tokens.refresh_token || cloudSession?.refresh_token,
          expires_at: Date.now() + Number(tokens.expires_in || 7200) * 1000,
          user,
        };
        cloudUser = user;
        try {
          localStorage.setItem(CLOUD_SESSION_KEY, JSON.stringify(cloudSession));
        } catch {
          // The current page can still use the session if persistence is blocked.
        }
        return cloudSession;
      }
      function clearCloudSession() {
        cloudSession = null;
        cloudUser = null;
        try {
          localStorage.removeItem(CLOUD_SESSION_KEY);
        } catch {
          // The current page is signed out even when browser storage is blocked.
        }
        cloudReady = false;
        archivedEditingId = null;
        trades = [];
        orderHistory = null;
        ruleTemplates = [];
        cloudKnownIds.clear();
        resetForm();
        dialog.close();
        decisionCheck.reset();
        render();
        $("#cloud-user-controls").classList.add("hidden");
        $("#cloud-login-controls").classList.remove("hidden");
        $("#journal-data-actions").classList.add("hidden");
        $("#journal-data-actions details").open = false;
        $("#clear-journal-status").textContent = "";
        $("#order-import-status").textContent = "";
        $("#position-import-status").textContent = "";
      }
      async function cloudFetch(
        base,
        path,
        { method = "GET", body, anonymous = false } = {},
      ) {
        const token = anonymous
          ? CLOUD_KEY
          : await cloudAccessToken();
        if (!token) throw new Error("请先登录 CloudBase。");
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
            cache: "no-store",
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
          const error = new Error("HTTP " + response.status + ": " + detail);
          error.status = response.status;
          throw error;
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
        if (refreshSession) return refreshSession;
        const session = cloudSession;
        refreshSession = (async () => {
          try {
            const refreshed = await cloudFetch(CLOUD_AUTH_API, "/auth/v1/token", {
              method: "POST",
              body: {
                grant_type: "refresh_token",
                refresh_token: session.refresh_token,
              },
              anonymous: true,
            });
            if (cloudSession !== session) throw new Error("登录状态已改变。");
            saveCloudSession(refreshed, session.user);
            return cloudSession.access_token;
          } catch (error) {
            if (cloudSession === session && [400, 401, 403].includes(error.status)) {
              clearCloudSession();
              throw new Error("登录已过期，请重新登录。");
            }
            throw error;
          } finally {
            refreshSession = null;
          }
        })();
        return refreshSession;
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
        const account = cloudUser?.id;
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
        if (!account || cloudUser?.id !== account) throw new Error("账号已切换，请重新登录。");
        cloudKnownIds = new Set(records.map(r => r.id));
        trades = records.filter(r => !r.psychology?.journalMetadata)
          .map(r => fromCloudTrade(r, actions));
        const metadata = kind => records.find(r => r.id === metadataId(kind))?.psychology.journalMetadata?.value;
        const rawOrders = metadata("okx-orders");
        orderHistory = rawOrders ? validateOrderHistory(rawOrders) : orderHistoryFromTrades(trades);
        const templates = metadata("rule-templates");
        ruleTemplates = Array.isArray(templates) ? templates : [];
        if (!cloudReady) decisionCheck.restore();
        cloudReady = true;
        render();
        cloudMessage(
          `已连接云端：${
            cloudUser?.email || cloudUser?.username || "当前账户"
          }，共 ${trades.length} 条记录。`,
        );
        $("#cloud-login-controls").classList.add("hidden");
        $("#cloud-user-controls").classList.remove("hidden");
        $("#journal-data-actions").classList.remove("hidden");
      }
      async function cloudWriteTrade(t, isNew = false) {
        const q = cloudDb.from("trade_records");
        const result = isNew
          ? await q.insert(cloudTradeRow(t))
          : await q.update(cloudTradeRow(t)).eq("id", t.id);
        requireCloud(result);
        cloudKnownIds.add(t.id);
      }
      async function cloudWriteAction(t, a) {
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
      }
      async function cloudUpdateAction(a) {
        requireCloud(
          await cloudDb.from("trade_actions").update({
            action_type: a.type,
            note: encodeActionNote(a),
            realized_pnl: a.pnl,
            occurred_at: a.at,
          }).eq("id", a.id),
        );
      }
      function metadataId(kind) {
        return executionId(JSON.stringify(["journal-metadata", kind, cloudUser.id]));
      }
      async function writeMetadata(kind, value) {
        const id = metadataId(kind);
        await cloudWriteTrade({
          id, date: today(), asset: kind, maxRisk: null, status: "planned",
          psychology: {journalMetadata: {kind, value}},
        }, !cloudKnownIds.has(id));
      }
      async function runCloudWrite(task) {
        if (!cloudReady || !cloudUser) throw new Error("请先登录并读取云端记录。");
        if (writingCloud) throw new Error("另一项云端操作正在进行，请稍后重试。");
        writingCloud = true;
        try {
          return await task();
        } finally {
          writingCloud = false;
        }
      }
      async function cloudStart(user) {
        if (!user?.id) throw new Error("登录没有返回账号标识。");
        cloudUser = user;
        try {
          await cloudLoad();
        } catch (error) {
          if (error.status === 401) clearCloudSession();
          throw error;
        }
      }
      async function restoreCloudSession() {
        const saved = readCloudSession();
        if (!saved) return;
        const login = $("#cloud-login");
        const register = $("#cloud-register");
        login.disabled = register.disabled = true;
        cloudMessage("正在恢复登录并读取云端记录…");
        cloudSession = saved;
        try {
          if (await cloudAccessToken()) await cloudStart(saved.user);
          else cloudMessage("登录已过期，请重新登录。");
        } catch (error) {
          cloudReport(error);
        } finally {
          login.disabled = register.disabled = false;
        }
      }
      async function cloudLogin() {
        if ($("#cloud-login").disabled || $("#cloud-register").disabled) return;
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
        if ($("#cloud-login").disabled || $("#cloud-register").disabled) return;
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
      const decisionCards = initDecisionCards({
        $, esc, id, stamp,
        getTrades: () => trades.filter(t => !isExecutionRecord(t)),
        getTemplates: () => ruleTemplates,
        async saveTemplate(template) {
          await runCloudWrite(async () => {
            const next = [...ruleTemplates, template];
            await writeMetadata("rule-templates", next);
            ruleTemplates = next;
          });
        },
      });
      async function saveQuickTrade(trade, previous, delta, refresh = render) {
        try {
          await runCloudWrite(async () => {
            const index = previous ? trades.indexOf(previous) : 0;
            if (index < 0) throw new Error("记录已更新，请重新打开。");
            const parent = parentTradeId(trade);
            if (parent && (!previous || parentTradeId(previous) !== parent) &&
              !trades.some(t => t.id === parent && canAttachPositionReview(t, trade.id))) {
              throw new Error("这笔原交易已不可关联，请重新选择。");
            }
            if (parent && trades.some(t => parentTradeId(t) === trade.id)) {
              throw new Error("这笔交易已有加减仓记录，请从卡片内补录新的操作。");
            }
            await cloudWriteTrade(trade, !previous && !cloudKnownIds.has(trade.id));
            if (delta.added) await cloudWriteAction(trade, delta.added);
            if (delta.edited) await cloudUpdateAction(delta.edited);
            if (delta.changed) requireCloud(await cloudDb.from("trade_actions").update({note: encodeActionNote(delta.changed)}).eq("id", delta.changed.id));
            if (delta.removed) requireCloud(await cloudDb.from("trade_actions").delete().eq("id", delta.removed));
            trades.splice(index, previous ? 1 : 0, trade);
          });
          refresh();
          return true;
        } catch (error) {
          cloudReport(error);
          alert(error.message);
          return false;
        }
      }
      const quickRecord = mountQuickRecord($("#quick-record"), {getTrades: () => trades, id, today, stamp, save: saveQuickTrade});
      async function saveBatch(entries) {
        try {
          await runCloudWrite(async () => {
            requireCloud(await cloudDb.from("trade_records").insert(entries.map(cloudTradeRow)));
            for (const entry of entries) cloudKnownIds.add(entry.id);
            trades.unshift(...entries);
          });
        } catch (error) {
          cloudReport(error);
          alert(error.message);
          return false;
        }
        render();
        return true;
      }
      const draftBox = $("#local-drafts");
      const draftList = $("#draft-list");
      const draftLabels = {backfill: "补录决策", entry: "记录决策", edit: "补充计划", reentry: "重新开仓", add: "加仓", reduce: "减仓", adjustment: "止盈止损", review: "决策复盘"};
      let draftTimer;
      const drafts = journalDrafts(() => cloudUser?.id, () => {
        clearTimeout(draftTimer);
        draftTimer = setTimeout(renderDrafts, 180);
      });
      function renderDrafts() {
        const entries = drafts.list();
        $("#draft-count").textContent = entries.length;
        if (!draftBox.open) {
          draftList.replaceChildren();
          return;
        }
        const hint = cloudUser ? "仅保存在当前浏览器，正式保存后自动移除。" : "登录后，未填完的内容会自动保存在当前浏览器。";
        draftList.innerHTML = `<small>${hint}</small>` + entries.map(({key, draft}) => {
          const [mode, sourceId] = key.split(":");
          const source = trades.find(t => t.id === (sourceId || draft.recordId || draft.values?.parentTradeId));
          const assets = [...(draft.queued || []).map(t => t.asset), draft.values?.asset || source?.asset].filter(Boolean);
          const title = assets.join("、") || "未填标的";
          const time = draft.savedAt ? new Date(draft.savedAt).toLocaleString("zh-CN", {hour12:false}) : "";
          const available = mode === "backfill" || mode === "entry" ? !draft.recordId || (source && !source.psychology?.processReview?.archivedAt)
            : source && (mode === "reentry" || !source.psychology?.processReview?.archivedAt);
          return `<div class="draft-row"><div><strong>${esc(title)}</strong> · ${esc(draftLabels[mode] || "其他")}<small>${esc(time)}</small></div>
            ${available ? `<button class="secondary" type="button" data-continue="${esc(key)}">继续填写</button>` : '<small>原记录已归档或不存在</small>'}</div>`;
        }).join("");
      }
      draftBox.addEventListener("toggle", renderDrafts);
      draftList.addEventListener("click", event => {
        const key = event.target.closest("[data-continue]")?.dataset.continue;
        if (!key || !drafts.read(key)) return;
        const [mode, sourceId] = key.split(":");
        if (mode === "backfill") {
          cardEditor.openBackfill();
          return;
        }
        if (mode === "entry") {
          draftBox.open = false;
          decisionCheck.restore();
          $("#decision-check").scrollIntoView({block: "start"});
          return;
        }
        const source = trades.find(t => t.id === sourceId);
        if (!source) return;
        if (mode === "review") {
          $("#search").value = "";
          $("#review-filter").checked = false;
          setTab("history-view");
          renderHistory();
          $(`#trade-list [data-process-review="${CSS.escape(sourceId)}"]`)?.scrollIntoView({block: "center"});
        } else if (mode === "adjustment") openAdjustments(source);
        else if (mode === "edit" || mode === "reentry") cardEditor.open(source, mode);
        else if (changesPosition(mode)) {
          const parent = parentTradeId(source) ? trades.find(t => t.id === parentTradeId(source)) : source;
          if (parent && canAttachPositionReview(parent) && !parent.psychology?.processReview?.archivedAt) cardEditor.open(parent, mode, source);
          else quickRecord.notifySaved("这笔原交易已不可关联。");
        }
      });
      const options = {getTrades: () => trades, tradeLabel, esc, id, today, stamp, save: saveQuickTrade, saveBatch, drafts};
      const decisionCheck = mountDecisionCheck($("#decision-check"), {...options, reopen: trade => cardEditor.open(trade, "reentry")});
      const dialog = $("#decision-dialog");
      const cardEditor = mountDecisionCheck($(".quick-entry", dialog), {...options, dialog, saveBatch: async entries => {
        const saved = await saveBatch(entries);
        if (saved) quickRecord.notifySaved("已补录 " + entries.length + " 笔决策");
        return saved;
      }, save: async (...args) => {
        const saved = await saveQuickTrade(...args);
        if (saved) {
          decisionCheck.refreshRecord(args[0]);
          quickRecord.notifySaved(args[0].asset + " · 已保存");
        }
        return saved;
      }});
      for (const buttonId of ["open-decision-backfill", "create-decision-backfill"]) {
        $("#" + buttonId).addEventListener("click", cardEditor.openBackfill);
      }
      function tradeLabel(trade) {
        const source = isExecutionRecord(trade) ? "OKX 导入" : "决策复盘";
        const time = trade.psychology?.stage === "after" && !isExecutionRecord(trade)
          ? (trade.psychology.decisionCheck?.executedAt ? formatTime(trade.psychology.decisionCheck.executedAt) : trade.date)
          : formatTime(trade.psychology?.recordedAt || trade.createdAt || trade.date);
        return [trade.asset, trade.direction, time, source].filter(Boolean).join(" · ");
      }
      async function savePositionEdit(form) {
        const trade = trades.find(t => t.id === form.dataset.positionRecordEdit);
        if (!trade || !changesPosition(trade.psychology?.decisionCheck?.action) || form.dataset.saving) return;
        const size = form.elements.size.value.trim();
        if (form.elements.size.required && !size) {
          form.elements.size.focus();
          return;
        }
        const parentId = form.elements.parentTradeId?.value;
        const parent = parentId && trades.find(t => t.id === parentId);
        if (parentId && !parent) return;
        const next = structuredClone(trade);
        const check = next.psychology.decisionCheck;
        check.thought = form.elements.reason.value.trim();
        check[positionRecordDetails(trade).state === "executed" ? "actualSize" : "changeSize"] = size;
        if (parent) {
          check.parentTradeId = parent.id;
          next.asset = parent.asset;
        }
        next.updatedAt = stamp();
        const card = form.closest(".position-record");
        const selector = `.position-record[data-id="${CSS.escape(trade.id)}"]`;
        form.dataset.saving = "true";
        try {
          await saveQuickTrade(next, trade, {}, parent ? render : () => {
            const missingParent = !trades.some(t => t.id === parentTradeId(next));
            for (const match of $$(selector)) {
              const anchor = match.parentElement;
              const owner = match.closest(".archived-review");
              match.outerHTML = positionRecordMarkup(next, esc, missingParent, owner && owner.dataset.id !== archivedEditingId);
              if (match === card) $(`${selector} [data-action="edit-position-record"]`, anchor)?.focus({preventScroll: true});
            }
          });
        } finally {
          delete form.dataset.saving;
        }
      }
      function openBackfill(trade) {
        if (changesPosition(trade?.psychology.decisionCheck?.action)) return;
        if (trade?.psychology.processReview?.archivedAt && trade.id !== archivedEditingId) return;
        const account = cloudUser?.id;
        backfillEditor.value.open(trade, async fields => {
          if (cloudUser?.id !== account) return "账户已切换，请重新打开补录。";
          const current = trade ? trades.find(t => t.id === trade.id) : null;
          if (trade && !current) return "找不到这条补录记录。";
          if (!fields.date || fields.date > today()) return "请选择今天或更早的日期。";
          const existingAction = current?.psychology.decisionCheck?.action;
          if (!Object.hasOwn(newBackfillActions, fields.action) &&
            !(fields.action === existingAction && Object.hasOwn(legacyExitActions, existingAction))) {
            return "请选择补录操作。";
          }
          return await saveDecisionReview(fields, current, true) ? "" : "保存失败，请重试。";
        });
      }
      function openArchive(trade, { correctAmounts = false } = {}) {
        const review = trade.psychology.processReview;
        if (!review?.outcome) return;
        if (correctAmounts) {
          if (!review.archivedAt || !canRecordExit(trade)) return;
        } else if (review.archivedAt && trade.id !== archivedEditingId) return;
        const account = cloudUser?.id;
        archiveEditor.value.open(trade, async fields => {
          if (cloudUser?.id !== account) return "账户已切换，请重新打开这条决策。";
          if (!trades.includes(trade)) return "记录已更新，请重新打开。";
          if (!correctAmounts && review.archivedAt && trade.id !== archivedEditingId) return "请重新进入更正。";
          const next = structuredClone(trade);
          const at = stamp();
          const archivedReview = next.psychology.processReview;
          if (canRecordExit(trade)) {
            if (correctAmounts) {
              if (Object.hasOwn(fields, "correctedRiskAtStop")) archivedReview.correctedRiskAtStop = fields.correctedRiskAtStop;
            } else {
              next.psychology.exitReview = updateExitReview(trade.psychology.exitReview, fields);
            }
            archivedReview.actualPnl = optionalNumber(fields.actualPnl);
          }
          if (!correctAmounts && (next.status === "open" || next.psychology.decisionCheck?.executedAt) && canRecordExit(trade)) next.status = "closed";
          archivedReview.archivedAt ||= at;
          next.updatedAt = at;
          if (!(await saveQuickTrade(next, trade, {}, () => {
            archivedEditingId = null;
            render();
            if (correctAmounts) {
              const entry = $(`#review-reconciliation [data-id="${CSS.escape(next.id)}"] .archive-entry`);
              if (entry) entry.open = true;
            }
          }))) return "保存失败，请重试。";
          quickRecord.notifySaved(next.asset + (review.archivedAt ? " · 更正已保存" : " · 复盘已归档"));
          return "";
        }, { correctAmounts });
      }
      function openAdjustments(trade) {
        if (trade.psychology.processReview?.archivedAt && trade.id !== archivedEditingId) return;
        const account = cloudUser?.id;
        const key = "adjustment:" + trade.id;
        adjustmentEditor.value.open(trade.psychology.exitAdjustments, async adjustments => {
          if (cloudUser?.id !== account) return "账户已切换，请重新打开这条决策。";
          const current = trades.find(t => t.id === trade.id);
          if (!current) return "找不到这条决策。";
          const next = structuredClone(current);
          next.psychology.exitAdjustments = adjustments;
          next.updatedAt = stamp();
          const saved = await saveQuickTrade(next, current, {}, () => {
            const panel = $(`#trade-list [data-id="${CSS.escape(next.id)}"] .exit-adjustments`);
            if (panel) panel.outerHTML = exitAdjustmentsMarkup(next, esc);
            renderAnalysis();
          });
          if (!saved) return "保存失败，请重试。";
          quickRecord.notifySaved(next.asset + " · 调整记录已保存");
          return "";
        }, {
          draft: drafts.read(key),
          plan: trade.psychology.decisionCheck?.plan,
          write: value => account === cloudUser?.id && drafts.write(key, value),
        });
      }
      function optionalNumber(value) {
        if (value == null || value === "") return undefined;
        const number = Number(value);
        return Number.isFinite(number) ? number : undefined;
      }
      async function saveDecisionReview(fields, previous, isBackfill = false) {
        const {lesson, date, asset, action, biasTags} = fields;
        const keepLegacy = !isBackfill && fields.execution === previous?.psychology.processReview?.outcome;
        const outcome = isBackfill ? fields.outcome : keepLegacy ? fields.execution : executionChoices[fields.execution]?.[1];
        if (!Object.hasOwn(outcomes, outcome) || changesPosition(previous?.psychology.decisionCheck?.action)) return false;
        if (outcome === "noTrade" && previous?.psychology.decisionCheck?.executedAt) return false;
        const review = previous?.psychology.processReview;
        if (review?.archivedAt && previous.id !== archivedEditingId) return false;
        const at = stamp();
        const next = previous ? structuredClone(previous) : {id: id(), createdAt: at, actions: [], maxRisk: null, psychology: {}};
        if (isBackfill) {
          next.date = date;
          next.asset = asset.trim();
          next.status = outcome === "noTrade" ? "skipped" : previous?.status === "open" ? "open" : "closed";
          next.psychology.stage = "after";
          next.psychology.recordedAt ||= at;
          next.psychology.opportunitySkipped = outcome === "noTrade";
          next.direction = Object.hasOwn(tradeDirections, fields.direction) ? fields.direction : "";
          const leverage = optionalNumber(fields.leverage);
          next.psychology.decisionCheck = {...next.psychology.decisionCheck, action, leverage: leverage >= 1 ? leverage : undefined};
          const check = next.psychology.decisionCheck;
          const levels = Object.fromEntries(Object.keys(exitPlanFields).map(key => [key, String(fields[key] ?? "").trim()]));
          if (Object.keys(levels).some(key => levels[key] !== (check.plan?.[key] ?? ""))) {
            if (check.plan) check.originalPlan ||= check.plan;
            check.plan = {...check.plan, ...levels, checkedAt: ""};
            if (!Object.values(check.plan).some(Boolean)) delete check.plan;
            rememberInitialAmounts(check, previous?.psychology.decisionCheck);
          }
        }
        next.psychology.processReview = {
          ...review,
          ...(!isBackfill && {execution: keepLegacy ? undefined : fields.execution, evidence: fields.evidence.trim()}),
          outcome,
          lesson: (lesson || "").trim(),
          biasTags: readBiasTags(biasTags),
          at,
        };
        if (isBackfill) {
          const expectedPnl = optionalNumber(fields.expectedPnl);
          const nextReview = next.psychology.processReview;
          if (expectedPnl !== undefined) {
            nextReview.expectedResult = expectedPnl > 0 ? "win" : expectedPnl < 0 ? "loss" : "flat";
            nextReview.expectedAmount = Math.abs(expectedPnl);
          } else if (readExpectedPnl(review) !== null) {
            delete nextReview.expectedResult;
            delete nextReview.expectedAmount;
          }
        }
        next.updatedAt = at;
        const refresh = review?.archivedAt ? () => {
          archivedEditingId = null;
          render();
        } : render;
        if (!(await saveQuickTrade(next, previous, {}, () => {
          drafts.write("review:" + next.id, null);
          refresh();
        }))) return false;
        quickRecord.notifySaved(next.asset + (isBackfill ? " · 补录已保存" : " · 决策复盘已保存"));
        return true;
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
        if (t.psychology?.decisionCheck) return !changesPosition(t.psychology.decisionCheck.action) && !t.psychology.processReview?.outcome;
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
        const relations = groupPositionReviews(trades);
        $("#review-reconciliation").innerHTML = from && to && from > to
          ? '<p class="notice">起始日期不能晚于结束日期。请调整筛选。</p>'
          : reviewReconciliationMarkup(decisions, from, to, esc, archivedEditingId, t => positionReviewMarkup(t, relations));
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
        renderTradeList($("#execution-list"), records, $("#execution-sort-filter").value, groupPositionReviews(trades));
      }
      function renderHistory() {
        const query = $("#search").value.trim().toLowerCase();
        const decisions = trades.filter(t => !isExecutionRecord(t) &&
          (!t.psychology?.processReview?.archivedAt || changesPosition(t.psychology?.decisionCheck?.action)));
        const relations = groupPositionReviews(trades);
        const pendingOnly = $("#review-filter").checked;
        const matchesSearch = t => !query || JSON.stringify(t).toLowerCase().includes(query);
        const records = [...decisions.filter(t => !relations.parents.has(parentTradeId(t))),
          ...trades.filter(t => isExecutionRecord(t) && relations.reviewsByParent.has(t.id))]
          .filter(t => pendingOnly ? needsReview(t) && matchesSearch(t) :
            (!isExecutionRecord(t) && matchesSearch(t)) || relations.reviewsByParent.get(t.id)?.some(matchesSearch));
        $("#history-count").textContent = decisions.filter(t => !changesPosition(t.psychology?.decisionCheck?.action)).length;
        renderTradeList($("#trade-list"), records, "newest", relations, matchesSearch);
        for (const form of $$("#trade-list [data-process-review]")) {
          const draft = drafts.read("review:" + form.dataset.processReview);
          if (!draft) continue;
          for (const name of ["execution", "evidence", "lesson"]) form.elements[name].value = draft[name] || "";
          for (const input of $$("[name=biasTags]", form)) {
            input.disabled = !draft.biasTags?.includes(input.value);
            input.previousElementSibling.setAttribute("aria-pressed", String(!input.disabled));
          }
          const editor = form.closest("details");
          editor.open = true;
          editor.dataset.unsaved = "";
          $(".review-unsaved", editor).textContent = "已恢复本机草稿";
        }
      }
      function render() {
        renderDrafts();
        quickRecord.refreshAssets();
        decisionCheck.refreshParents();
        renderHistory();
        renderExecutions();
        renderAnalysis();
      }
      function positionReviewMarkup(trade, relations, includeReview) {
        const reviews = [...(relations.reviewsByParent.get(trade.id) || [])]
          .filter(review => !includeReview || includeReview(review))
          .sort((a, b) => (a.date || '').localeCompare(b.date || '') || (a.createdAt || '').localeCompare(b.createdAt || ''));
        const locked = Boolean(trade.psychology?.processReview?.archivedAt) && trade.id !== archivedEditingId;
        const button = !locked && canAttachPositionReview(trade) && !trade.psychology?.decisionCheck?.action
          ? `<div class="trade-shortcuts">${positionButtons}</div>` : "";
        if (!reviews.length && !button) return "";
        return `<section class="position-reviews" aria-label="加减仓记录">
          ${button}${reviews.length ? `<details open><summary>加减仓记录（${reviews.length}）</summary>${reviews.map(review => positionRecordMarkup(review, esc, false, locked)).join("")}</details>` : ""}
        </section>`;
      }
      function renderTradeList(list, records, sortOrder, relations, includeReview) {
        const orderTime = t => t.psychology?.decisionCheck?.executedAt || t.createdAt || "";
        records.sort((a, b) => sortOrder === "newest" ? orderTime(b).localeCompare(orderTime(a)) : orderTime(a).localeCompare(orderTime(b)));
        if (!records.length) {
          list.innerHTML =
            '<div class="empty"><strong>当前筛选下没有记录</strong></div>';
          return;
        }
        list.innerHTML = records
          .map((t) => {
            const positionReviews = positionReviewMarkup(t, relations, includeReview);
            const missingParent = changesPosition(t.psychology?.decisionCheck?.action) && !relations.parents.has(parentTradeId(t));
            if (t.psychology?.decisionCheck) return decisionReviewMarkup(t, esc, positionReviews, missingParent);
            if (t.psychology?.positionHistory) {
              const p = t.psychology.positionHistory;
              const moneyField = n => n == null ? "未提供" : amount(n, p.currency);
              return `<article class="panel trade-card" data-id="${esc(t.id)}"><div class="trade-name"><h3>${esc(t.asset)}</h3><span class="tag">OKX 仓位 CSV</span><span>${esc(t.direction)} · ${p.closed ? "已平仓" : esc(p.type)}</span></div>
                <p>${esc(formatTime(p.openedAt))} → ${esc(formatTime(p.updated))}</p>
                <strong>${p.closed ? "整笔净盈亏" : "截至导出时已实现净额"} · ${moneyField(p.net)}</strong>
                <p>平仓盈亏 ${moneyField(p.gross)} · 手续费 ${moneyField(p.fee)} · 资金费 ${moneyField(p.funding)} · 强平清算费 ${moneyField(p.liquidation)}</p>${positionReviews}</article>`;
            }
            if (t.psychology?.orderExecution) return orderExecutionMarkup(t, positionReviews);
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
          ${executionRecord ? '<div class="trade-controls"><span class="tag">OKX 导入 · 事后数据</span></div>' : `<div class="trade-controls"><label class="status-control">当前状态<select data-status-for="${esc(t.id)}" aria-label="修改${esc(t.asset || "该记录")}状态"><option value="skipped" ${t.status === "skipped" ? "selected" : ""}>已跳过机会</option><option value="planned" ${t.status === "planned" ? "selected" : ""}>计划中</option><option value="open" ${t.status === "open" ? "selected" : ""}>持仓中</option><option value="closed" ${t.status === "closed" ? "selected" : ""}>已结束</option><option value="cancelled" ${t.status === "cancelled" ? "selected" : ""}>已取消</option></select></label></div>`}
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
              `<h4 class="action-title">追加后续操作</h4>${t.status === "closed" || t.status === "cancelled" ? '<p class="event-note">这条记录已结束 / 取消，补录“执行进场”会重新标记为持仓中。</p>' : ""}<form class="action-form" data-action-form="${esc(
                    t.id,
                  )}">
              <div><label>操作类型</label><select name="type"><option value="entry">执行进场</option><option value="stop">调整止损</option><option value="exit">完全退出</option><option value="stopped">止损退出</option><option value="mark">浮动盈亏更新</option><option value="reassess">重新评估</option><option value="cancel">取消计划</option><option value="note">备注</option></select></div>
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
          </details>${positionReviews}${executionRecord ? "" : '<div class="trade-card-delete"><button class="danger" data-action="delete" type="button">删除记录</button></div>'}</article>`;
          })
          .join("");
      }
      function orderExecutionMarkup(t, positionReviews) {
        const x = t.psychology.orderExecution;
        const label = x.complete ? "已平仓" : x.startMissing ? "缺少期初开仓" : x.issue ? "数量或方向待核对" : "导出末尾未平完";
        const net = x.moneyKnown ? amount(x.gross + x.fees, x.currency) : "金额待核对";
        return `<article class="panel trade-card" data-id="${esc(t.id)}">
          <div class="trade-top"><div><div class="trade-name"><h3>${esc(t.asset)}</h3><span class="tag">${esc(t.direction)}</span><span class="badge">${label}</span></div>
          <div class="trade-date">${esc(t.createdAt)} → ${esc(x.lastAt)} · ${x.orders.length} 次委托执行</div></div>
          <div class="trade-stats"><div><div class="metric-label">${x.complete ? "已平仓净额" : "范围内已实现净额"} · 不含资金费</div><div class="pnl ${x.gross + x.fees < 0 ? "negative" : "positive"}">${net}</div></div></div>
          <p class="privacy">已实现盈亏 ${amount(x.gross,x.currency)} · 手续费 ${amount(x.fees,x.currency)}${x.complete ? "" : " · 范围未闭合，不计入完整交易胜率；不代表当前真实持仓。"}</p>
          ${t.review ? `<p class="privacy">备注 · ${esc(t.review)}</p>` : ""}
          <details class="trade-details"><summary>展开开仓、加减仓与平仓明细</summary><div class="timeline">${x.orders.map(o => `<div class="event"><div>${esc(o['Order Time'])}</div><div><strong>${esc(({ 'Open long':'开多', 'Close long':'平多', 'Open short':'开空', 'Close short':'平空' })[o.Side] || o.Side)}</strong><div>${esc(o['Filled Amount'])} ${esc(o['Amount Unit'])} · 均价 ${amount(o['Avg. Filled Price'],o['Price Unit'])}</div><small>订单 ${esc(o['Order ID'])}</small></div><div>盈亏 ${amount(o.PNL,o['Price Unit'])}<br>费用 ${amount(o.Fee,o['Fee Unit'])}</div></div>`).join("")}</div></details>${positionReviews}</article>`;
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
          <form data-review-form="${esc(t.id)}" class="form-grid process-review-form">
            <label class="field"><span>整笔最终净盈亏 *</span><input name="netPnl" type="number" step="any" required ${skippedOpportunity ? 'readonly value="0"' : `value="${result.netPnl != null ? esc(result.netPnl) : calculated.known ? esc(calculated.pnl) : ""}"`} placeholder="亏损填负数，持平请明确填 0"><small>${result.stale ? "复盘后流水或状态有变，预填的旧净额需要重新核对；确认前不计入结果分析。" : result.netPnl != null ? "已保存的最终净额" : calculated.known ? "已预填流水合计，请核对是否包含所有成本。" : "未填写不会被当作持平。"}</small></label>
            <label class="field"><span>盈亏币种 *</span><input name="currency" required pattern="[A-Za-z0-9]{2,10}" maxlength="10" value="${esc(t.psychology?.decisionCard?.currency || calculated.currency)}" placeholder="如 USDT、USD、BTC"></label>
            ${decisionCards.reviewFields(t)}
            ${biasFieldsMarkup(result.biasTags)}
            <label class="field"><span>整笔交易实际执行情况 *</span><select name="discipline" required><option value="">结束后重新核对</option>${Object.entries(DISCIPLINES).map(([key, label]) => `<option value="${key}" ${result.discipline === key ? "selected" : ""}>${label}</option>`).join("")}</select><small>从进场、持仓到退出一起核对，和入场时的自我判断分开保存。</small></label>
            <label class="field"><span>当时的行情情况（选填）</span><input name="context" value="${esc(result.context || "")}" placeholder="例如：上涨趋势 / 震荡 / 突发消息"></label>
            <label class="field full"><span>实际偏离了哪些规则？（选填）</span><textarea name="deviation" rows="1" placeholder="例如 止损往外移">${esc(result.deviation || "")}</textarea></label>
            <label class="field full"><span>下次想改什么？（选填）</span><textarea name="review" rows="1" placeholder="例如 等待信号确认">${esc(t.review || "")}</textarea></label>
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
        const types = ["entry", "stop", "exit", "stopped", "mark", "reassess", "cancel", "note"];
        if (!types.includes(action.type)) types.push(action.type);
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
      $("#trade-form").addEventListener("submit", async (e) => {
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
        const previous = editingId && trades.find(t => t.id === editingId);
        const alreadyEntered = entryStage === "after";
        const savedTrades = previous ? [{
          ...previous, ...items[0], updatedAt: stamp(),
        }] : items.map(item => {
          const saved = { ...item, id: id(), createdAt: stamp(), status: item.psychology.decisionCard?.actual === "skip" ? "skipped" : alreadyEntered ? "open" : "planned", actions: [], review: "" };
          if (alreadyEntered && saved.status !== "skipped") saved.actions.push({
            id: id(), at: stamp(), type: "entry",
            note: `先下单后补记。情绪：${item.psychology.emotion || "未记录"}；${item.psychology.skipped || "未填写跳过项"}`,
            pnl: null,
          });
          return saved;
        });
        if (previous && card && previousCard?.actual !== card.actual && ["planned", "skipped"].includes(previous.status) && !previous.actions?.length) {
          savedTrades[0].status = card.actual === "skip" ? "skipped" : "planned";
          savedTrades[0].psychology.opportunitySkipped = savedTrades[0].status === "skipped";
        }
        try {
          await runCloudWrite(async () => {
            for (const saved of savedTrades) {
              await cloudWriteTrade(saved, isNew);
              if (isNew) for (const action of saved.actions) await cloudWriteAction(saved, action);
            }
            if (previous) trades.splice(trades.indexOf(previous), 1, savedTrades[0]);
            else trades.unshift(...savedTrades);
          });
          render();
          resetForm();
          quickRecord.notifySaved(isNew ? "保存成功 · " + savedTrades.length + " 条记录" : "修改已保存");
        } catch (error) {
          $("#form-status").textContent = error.message;
        }
      });
      function cancelTradeEdit() {
        if (!writingCloud) resetForm();
      }
      $("#reset-trade-form").addEventListener("click", cancelTradeEdit);
      $("#cancel-edit").addEventListener("click", cancelTradeEdit);
      $("#close-edit-modal").addEventListener("click", cancelTradeEdit);
      $("#edit-modal").addEventListener("click", (event) => {
        if (event.target.id === "edit-modal") cancelTradeEdit();
      });
      document.addEventListener("keydown", (event) => {
        if (event.key === "Escape" && editingId && !$(".el-message-box")) cancelTradeEdit();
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
      function markReviewUnsaved(target) {
        const editor = target.closest("[data-process-review]")?.closest(".process-review-editor");
        if (!editor) return;
        editor.dataset.unsaved = "";
        const form = target.closest("[data-process-review]");
        if (!form.closest("#trade-list")) return;
        const data = new FormData(form);
        const ok = drafts.write("review:" + form.dataset.processReview, {...Object.fromEntries(data), biasTags: data.getAll("biasTags")});
        $(".review-unsaved", editor).textContent = ok ? "草稿已存到本机" : "未缓存";
      }
      document.addEventListener("input", e => markReviewUnsaved(e.target));
      document.addEventListener("click", async (e) => {
        const biasButton = e.target.closest("[data-bias-option]");
        if (biasButton) {
          const selected = biasButton.getAttribute("aria-pressed") !== "true";
          biasButton.setAttribute("aria-pressed", String(selected));
          biasButton.nextElementSibling.disabled = !selected;
          markReviewUnsaved(biasButton);
          return;
        }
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
        if (btn.dataset.action === "discard-review") {
          if (!window.confirm("放弃未保存的复盘内容？")) return;
          drafts.write("review:" + t.id, null);
          renderHistory();
          return;
        }
        if (btn.dataset.action === "archive-review" && !changesPosition(t.psychology?.decisionCheck?.action) && !t.psychology?.processReview?.archivedAt) {
          if (!btn.previousElementSibling?.matches(".process-review-editor[open], .process-review-editor[data-unsaved]")) openArchive(t);
        }
        const correctAmounts = btn.dataset.action === "correct-archived-amounts";
        if (correctAmounts || (btn.dataset.action === "edit-archived-exit" && t.id === archivedEditingId)) {
          if ($("#review-reconciliation .process-review-editor[data-unsaved]")) {
            quickRecord.notifySaved("请先保存复盘修改，再更正盈亏或退出结果。");
            return;
          }
          openArchive(t, { correctAmounts });
        }
        if (btn.dataset.action === "edit-archived-review" && t.psychology?.processReview?.archivedAt) {
          if (!(await confirmSave(null, "这条复盘已归档。确认进入更正？"))) return;
          archivedEditingId = t.id;
          renderAnalysis();
          requestAnimationFrame(() => $(`#review-reconciliation [data-id="${CSS.escape(t.id)}"]`)?.scrollIntoView({behavior: "smooth", block: "start"}));
        }
        if (btn.dataset.action === "cancel-archived-edit" && t.id === archivedEditingId) {
          if (card.querySelector(".process-review-editor[data-unsaved]") && !(await confirmCancel())) return;
          archivedEditingId = null;
          renderAnalysis();
        }
        if (btn.dataset.action === "review") {
          const panel = card.querySelector("[data-review-panel]");
          panel.open = true;
          panel.scrollIntoView({ behavior: "smooth", block: "nearest" });
          panel.querySelector("input").focus({ preventScroll: true });
        }
        if (btn.dataset.action === "position-check") quickRecord.openPositionCheck(t);
        if (btn.dataset.action === "edit-decision-check") cardEditor.open(t, "edit");
        if (btn.dataset.action === "reentry") cardEditor.open(t, "reentry");
        if (changesPosition(btn.dataset.action) && canAttachPositionReview(t)) cardEditor.open(t, btn.dataset.action);
        if (btn.dataset.action === "record-position-plan" && changesPosition(t.psychology?.decisionCheck?.action)) {
          const parent = trades.find(item => item.id === parentTradeId(t));
          if (parent) cardEditor.open(parent, t.psychology.decisionCheck.action, t);
        }
        if (btn.dataset.action === "edit-position-record" && changesPosition(t.psychology?.decisionCheck?.action)) {
          if ($("[data-position-record-edit]", card)) return;
          const missingParent = !trades.some(trade => trade.id === parentTradeId(t));
          const options = missingParent ? listParentTrades(trades, t.id)
            .map(trade => `<option value="${esc(trade.id)}">${esc(tradeLabel(trade))}</option>`).join("") : "";
          card.insertAdjacentHTML("beforeend", positionRecordEditorMarkup(t, esc, options));
          $(".position-record-actions", card).classList.add("hidden");
          $("[data-position-record-edit] [name=size]", card).focus({preventScroll: true});
        }
        if (btn.dataset.action === "cancel-position-edit") {
          const editor = btn.closest("[data-position-record-edit]");
          if (!editor || editor.dataset.saving) return;
          editor.remove();
          $(".position-record-actions", card).classList.remove("hidden");
          $("[data-action=edit-position-record]", card).focus({preventScroll: true});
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
          await saveQuickTrade(next, current, {removed: action.id});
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
          if (t.psychology?.processReview?.archivedAt && t.id !== archivedEditingId) return;
          const what = changesPosition(t.psychology?.decisionCheck?.action) ? "这条加减仓记录" : `${t.asset} 的整笔记录及其操作流水`;
          if (!(await confirmTradeDeletion(btn, `删除${what}？此操作无法撤销。`)) ||
            !trades.some(trade => trade.id === t.id)) return;
          try {
            await runCloudWrite(async () => {
              requireCloud(await cloudDb.from("trade_actions").delete().eq("trade_id", t.id));
              requireCloud(await cloudDb.from("trade_records").delete().eq("id", t.id));
              drafts.clear(t.id);
              cloudKnownIds.delete(t.id);
              trades = trades.filter(x => x.id !== t.id);
              if (archivedEditingId === t.id) archivedEditingId = null;
            });
            render();
            quickRecord.notifySaved("云端记录已删除。");
          } catch (error) { cloudReport(error); alert(error.message); }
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
          if (!(await saveQuickTrade(next, current, {removed: eventId}))) quickRecord.notifySaved("删除失败，请重试。");
        }
      });
      document.addEventListener("change", async (e) => {
        markReviewUnsaved(e.target);
        const actionType = e.target.closest('[data-action-form] [name="type"]');
        if (actionType) {
          const prompt = actionType.form.querySelector("[data-action-guidance]");
          prompt.textContent = actionType.value === "stop" ? "对照原定止损。这次调整由哪个价格或信号触发？如果是想多等一次反弹，重新核对调整后的预计亏损。" : "";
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
        const next = structuredClone(trade);
        next.status = statusSelect.value;
        statusSelect.value = trade.status;
        if (next.status === "cancelled" && !(await confirmSave(null, "确认将这笔交易标记为已取消？"))) return;
        next.psychology ||= {};
        next.psychology.opportunitySkipped = next.status === "skipped";
        if (next.status !== "closed") invalidateReview(next, "status");
        next.updatedAt = stamp();
        await saveQuickTrade(next, trade, {});
      });
      document.addEventListener("submit", async (e) => {
        const form = e.target.closest("[data-position-record-edit], [data-process-review], [data-review-form], [data-event-edit], [data-action-form]");
        if (!form) return;
        e.preventDefault();
        if (!form.reportValidity() || form.dataset.saving) return;
        if (form.hasAttribute("data-position-record-edit")) {
          await savePositionEdit(form);
          return;
        }
        const t = trades.find(trade => trade.id === (form.dataset.processReview || form.dataset.reviewForm ||
          form.dataset.actionForm || form.closest("[data-id]")?.dataset.id));
        if (!t) return;
        const fd = new FormData(form);
        const next = structuredClone(t);
        const delta = {};
        if (form.hasAttribute("data-review-form")) {
          const skip = t.status === "skipped" && !(t.actions || []).some(a => ["entry", "add"].includes(a.type));
          const netPnl = skip ? 0 : Number(fd.get("netPnl"));
          const discipline = String(fd.get("discipline"));
          if (String(fd.get("netPnl")).trim() === "" || !Number.isFinite(netPnl) || !Object.hasOwn(DISCIPLINES, discipline)) return;
          next.psychology = { ...t.psychology, result: {
            ...t.psychology?.result,
            ...decisionCards.comparisonData(fd, t),
            stale: false, netPnl, discipline,
            currency: String(fd.get("currency")).trim().toUpperCase(),
            context: String(fd.get("context")).trim(),
            deviation: String(fd.get("deviation")).trim(),
            biasTags: readBiasTags(fd.getAll("biasTags")),
            reviewedAt: stamp(),
          } };
          next.review = String(fd.get("review")).trim();
          next.status = skip ? "skipped" : "closed";
        }
        if (form.hasAttribute("data-event-edit") || form.hasAttribute("data-action-form")) {
          const editing = form.hasAttribute("data-event-edit");
          const action = editing ? next.actions.find(item => item.id === form.dataset.eventId) : { id: id() };
          const at = editing ? new Date(String(fd.get("at"))) : new Date();
          if (!action || !Number.isFinite(at.getTime())) return;
          if (editing) invalidateReview(next, action.type, action.pnl);
          const type = String(fd.get("type"));
          Object.assign(action, {
            at: at.toISOString(), type,
            note: String(fd.get("note")).trim(),
            size: String(fd.get("size") || "").trim(),
            price: String(fd.get("price") || "").trim(),
            pnl: type === "mark" ? null : optionalNumber(fd.get("pnl")) ?? null,
            unrealizedPnl: optionalNumber(fd.get("unrealizedPnl")) ?? null,
          });
          if (form.hasAttribute("data-pnl-mark")) {
            const review = t.psychology.processReview;
            if (type !== "mark" || action.unrealizedPnl == null || review?.archivedAt || review?.outcome === "noTrade" ||
                !["planned", "open"].includes(t.status)) return;
            next.status = "open";
          }
          if (!editing && ["entry", "add"].includes(type) && ["planned", "skipped"].includes(t.status)) {
            quickRecord.openPositionCheck(t, action);
            return;
          }
          invalidateReview(next, type, action.pnl);
          if (editing) delta.edited = action;
          else {
            next.actions.push(action);
            delta.added = action;
            if (type === "entry" || type === "add") { next.status = "open"; next.psychology.opportunitySkipped = false; }
            if (type === "exit" || type === "stopped") next.status = "closed";
            if (type === "cancel") next.status = "cancelled";
          }
        }
        form.dataset.saving = "true";
        try {
          if (fd.get("type") === "cancel" && !(await confirmSave(form, "确认取消这笔交易计划？"))) return;
          if (form.hasAttribute("data-process-review")) {
            await saveDecisionReview({...Object.fromEntries(fd), biasTags: fd.getAll("biasTags")}, t);
          } else {
            next.updatedAt = stamp();
            if (await saveQuickTrade(next, t, delta)) quickRecord.notifySaved("已保存 · " + t.asset);
          }
        } finally {
          delete form.dataset.saving;
        }
      });
      $("#search").addEventListener("input", renderHistory);
      $("#review-filter").addEventListener("change", renderHistory);
      $("#execution-search").addEventListener("input", renderExecutions);
      ["execution-type-filter", "execution-status-filter", "execution-sort-filter"].forEach(id =>
        $("#" + id).addEventListener("change", renderExecutions),
      );
      ["analysis-stage", "analysis-currency", "analysis-dimension"].forEach(id =>
        $("#" + id).addEventListener("change", renderAnalysis),
      );
      watch(() => [journalDates.from, journalDates.to], renderAnalysis);
      watch(() => [journalDates.executionFrom, journalDates.executionTo], renderExecutions);
      $("#analysis-reset").addEventListener("click", () => {
        Object.assign(journalDates, recentDateRange({ months: 1 }));
        $("#analysis-stage").value = "before";
        $("#analysis-currency").value = "all";
        renderAnalysis();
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
      async function importPositions(tables) {
        const message = $("#position-import-status");
        const positions = tables.flatMap(parsePositionTable);
        const account = cloudUser?.id;
        if (!(await confirmSave(null, "确认将 OKX 仓位历史导入当前云端账号？"))) return;
        const {added, count} = await runCloudWrite(async () => {
          if (cloudUser.id !== account) throw new Error("账号已切换，请重新选择文件。");
          const previous = new Map(trades.map(t => [t.id, t]));
          const merged = mergePositionCsv(trades, positions);
          const changed = merged.filter(t => previous.get(t.id) !== t);
          for (const trade of changed) await cloudWriteTrade(trade, !cloudKnownIds.has(trade.id));
          const added = merged.length - trades.length;
          trades = merged;
          return {added, count: changed.length};
        });
        message.textContent = `云端已保存仓位历史 ${positions.length} 行，新增 ${added} 条，更新 ${count - added} 条。`;
        $("#execution-details").open = true;
        showExecutions("position");
      }
      async function readImportTables(files) {
        const account = cloudUser?.id;
        const tables = await Promise.all(files.map(async file => readOkxTable(await file.text())));
        if (cloudUser?.id !== account) throw new Error("账号已切换，请重新选择文件。");
        return tables;
      }
      $("#position-csv").addEventListener("change", async e => {
        const files = Array.from(e.target.files || []);
        e.target.value = "";
        if (!files.length) return;
        try {
          if (!cloudReady) throw new Error("请先登录并读取云端记录。");
          await importPositions(await readImportTables(files));
        } catch (error) {
          $("#position-import-status").textContent = "导入失败：" + error.message;
        }
      });
      async function writeOrderHistory(data) {
        validateOrderHistory(data);
        const merged = mergeOrderExecutions(trades, buildOrderExecutions(data));
        for (const trade of merged.filter(t => t.psychology?.orderExecution)) {
          await cloudWriteTrade(trade, !cloudKnownIds.has(trade.id));
        }
        await writeMetadata("okx-orders", data);
        trades = merged;
        orderHistory = data;
        $("#execution-type-filter").value = "execution";
        setTab("orders-view");
        render();
      }
      async function importFile(e) {
        const file = e.target.files?.[0];
        if (!file) return;
        e.target.value = "";
        const fromOrders = e.target.id === "order-import-file";
        const status = $("#order-import-status");
        const account = cloudUser?.id;
        try {
          if (!cloudReady) throw new Error("请先登录并读取云端记录。");
          if (/\.csv$/i.test(file.name)) {
            const [table] = await readImportTables([file]);
            if (table.headers.includes("Position Create Time")) {
              setTab("orders-view");
              try { await importPositions([table]); }
              catch (error) { $("#position-import-status").textContent = "导入失败：" + error.message; }
              return;
            }
            const batch = parseOrderTable(table);
            if (!(await confirmSave(null, "确认导入 OKX 明细到当前云端账号？"))) return;
            await runCloudWrite(async () => {
              if (cloudUser.id !== account) throw new Error("账号已切换，请重新选择文件。");
              const { data, added, updated } = mergeOrderCsv(orderHistory, batch);
              if (added || updated) await writeOrderHistory(data);
              const kind = batch.isFill ? "成交" : "委托";
              status.textContent = `已读取${kind} ${batch.records.length} 行，云端新增 ${added} 条，更新 ${updated} 条。`;
              setTab("orders-view");
            });
            return;
          }
          const data = JSON.parse((await file.text()).replace(/^\uFEFF/, ""));
          if (fromOrders || data?.schema === ORDER_HISTORY_KEY) validateOrderHistory(data);
          else if (!Array.isArray(data) && !Array.isArray(data?.trades)) throw new Error("备份格式不正确");
          if (!(await confirmSave(null, "确认导入文件到当前云端账号？"))) return;
          await runCloudWrite(async () => {
            if (cloudUser.id !== account) throw new Error("账号已切换，请重新选择文件。");
            if (fromOrders || data?.schema === ORDER_HISTORY_KEY) {
              await writeOrderHistory(data);
              status.textContent = `云端已保存委托成交 JSON，共 ${data.orders.length} 条委托。`;
              return;
            }
            const incoming = Array.isArray(data) ? data : data.trades;
            const existing = new Map(trades.map(t => [t.id, t]));
            let added = 0, actionCount = 0;
            for (const trade of new Map(incoming.filter(t => t?.id).map(t => [t.id, t])).values()) {
              if (!trade?.id || !trade.asset || !trade.date) continue;
              const knownTrade = existing.get(trade.id);
              const target = knownTrade || {...trade, actions: []};
              if (!knownTrade && !cloudKnownIds.has(trade.id)) {
                await cloudWriteTrade(target, true);
                added++;
              }
              const actions = Array.isArray(trade.actions) ? trade.actions : [];
              const currentIds = new Set((target.actions || []).map(a => a.id));
              for (const action of actions) {
                if (!action?.id || currentIds.has(action.id)) continue;
                await cloudWriteAction(target, action);
                currentIds.add(action.id);
                actionCount++;
              }
            }
            await cloudLoad();
            alert(`已保存到云端：新增 ${added} 条记录，补齐 ${actionCount} 条操作流水。`);
          });
        } catch (error) {
          if (cloudReady && cloudUser?.id === account && !writingCloud) {
            try { await cloudLoad(); } catch {}
          }
          if (fromOrders) status.textContent = "导入失败：" + error.message;
          else alert("导入失败：" + error.message);
        }
      }
      $("#import-file").addEventListener("change", importFile);
      $("#order-import-file").addEventListener("change", importFile);
      $("#clear-journal").addEventListener("click", async (event) => {
        if (!cloudReady) {
          alert("请先登录云端账号。");
          return;
        }
        const button = event.currentTarget;
        if (button.disabled) return;
        const status = $("#clear-journal-status");
        button.disabled = true;
        status.textContent = "";
        const account = cloudUser?.id;
        try {
          if (!(await confirmClearJournal(() => cloudReady && cloudUser?.id === account))) return;
          await runCloudWrite(async () => {
            if (orderHistory && !cloudKnownIds.has(metadataId("okx-orders"))) await writeMetadata("okx-orders", orderHistory);
            for (const trade of trades) {
              requireCloud(await cloudDb.from("trade_actions").delete().eq("trade_id", trade.id));
              requireCloud(await cloudDb.from("trade_records").delete().eq("id", trade.id));
            }
            editingId = null;
            drafts.clear();
            decisionCheck.reset();
            await cloudLoad();
            status.textContent = "云端交易日志、复盘和操作流水已清空。";
            cloudMessage(status.textContent);
          });
        } catch (error) {
          if (!writingCloud && cloudReady) {
            try { await cloudLoad(); } catch {}
          }
          status.textContent = "清空未完成：" + error.message;
          cloudMessage(status.textContent);
        } finally {
          button.disabled = false;
        }
      });
      $("#cloud-login").addEventListener("click", cloudLogin);
      $("#cloud-register").addEventListener("click", cloudRegister);
      $("#cloud-password").addEventListener("keydown", (e) => {
        if (e.key === "Enter") cloudLogin();
      });
      $("#cloud-logout").addEventListener("click", async () => {
        if (writingCloud) {
          cloudMessage("云端保存正在进行，请完成后退出。");
          return;
        }
        const result = await cloudAuth.signOut();
        requireCloud(result);
        cloudMessage("已退出云端账号。");
      });
      journalDates.trade = today();
      addPosition();
      render();
      restoreCloudSession();
    });
}
