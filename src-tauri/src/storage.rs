use crate::models::*;
use chrono::{DateTime, Duration, Local};
use rusqlite::{params, params_from_iter, types::Value, Connection, Row};
use std::path::PathBuf;
use std::sync::Mutex;

/// Thread-safe SQLite v2 storage (`tokenmeter.db`).
pub struct Storage {
    conn: Mutex<Connection>,
}

impl Storage {
    /// Open or create `tokenmeter.db` and initialize the v2 schema and indexes.
    pub fn new(db_path: PathBuf) -> Result<Self, String> {
        if let Some(parent) = db_path.parent() {
            if !parent.as_os_str().is_empty() {
                std::fs::create_dir_all(parent)
                    .map_err(|e| format!("Failed to create data directory {}: {e}", parent.display()))?;
            }
        }

        let conn = Connection::open(&db_path)
            .map_err(|e| format!("Failed to open database {}: {e}", db_path.display()))?;

        conn.execute_batch(
            "
            PRAGMA journal_mode = WAL;
            PRAGMA foreign_keys = ON;
            PRAGMA busy_timeout = 5000;

            CREATE TABLE IF NOT EXISTS requests (
                id           INTEGER PRIMARY KEY AUTOINCREMENT,
                ts           INTEGER NOT NULL,
                tool         TEXT NOT NULL,
                provider_id  TEXT NOT NULL,
                model        TEXT NOT NULL,
                key_mask     TEXT NOT NULL,
                protocol     TEXT NOT NULL,
                stream       INTEGER NOT NULL,
                status       INTEGER NOT NULL,
                latency_ms   INTEGER NOT NULL,
                input        INTEGER NOT NULL,
                cached_input INTEGER NOT NULL,
                cache_write  INTEGER NOT NULL,
                output       INTEGER NOT NULL,
                reasoning    INTEGER NOT NULL,
                cost         REAL NOT NULL,
                currency     TEXT NOT NULL,
                error        TEXT
            );
            CREATE INDEX IF NOT EXISTS idx_requests_ts ON requests(ts);
            CREATE INDEX IF NOT EXISTS idx_requests_provider ON requests(provider_id);
            CREATE INDEX IF NOT EXISTS idx_requests_tool ON requests(tool);

            CREATE TABLE IF NOT EXISTS balance_snapshots (
                id          INTEGER PRIMARY KEY AUTOINCREMENT,
                ts          INTEGER NOT NULL,
                provider_id TEXT NOT NULL,
                currency    TEXT NOT NULL,
                balance     REAL NOT NULL,
                raw_json    TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_balance_provider_ts ON balance_snapshots(provider_id, ts);
            ",
        )
        .map_err(|e| format!("Failed to initialize database schema: {e}"))?;

        Ok(Self {
            conn: Mutex::new(conn),
        })
    }

    fn lock_conn(&self) -> std::sync::MutexGuard<'_, Connection> {
        self.conn.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Delete request and balance snapshot records older than `retention_days`.
    pub fn cleanup_older_than_days(&self, retention_days: u32) -> Result<usize, String> {
        if retention_days == 0 {
            return Ok(0);
        }
        let cutoff_ts = (Local::now() - Duration::days(retention_days as i64)).timestamp();
        let conn = self.lock_conn();
        let req_deleted = conn
            .execute("DELETE FROM requests WHERE ts < ?1", params![cutoff_ts])
            .map_err(|e| format!("Failed to clean old requests: {e}"))?;
        let bal_deleted = conn
            .execute(
                "DELETE FROM balance_snapshots WHERE ts < ?1",
                params![cutoff_ts],
            )
            .map_err(|e| format!("Failed to clean old balance snapshots: {e}"))?;
        Ok(req_deleted + bal_deleted)
    }

    /// Insert a proxied request record and return the stored record with its generated `id`.
    pub fn insert_request(&self, rec: &NewRequestRecord) -> Result<RequestRecord, String> {
        let conn = self.lock_conn();
        conn.execute(
            "INSERT INTO requests (
                ts, tool, provider_id, model, key_mask, protocol, stream,
                status, latency_ms, input, cached_input, cache_write,
                output, reasoning, cost, currency, error
            ) VALUES (
                ?1, ?2, ?3, ?4, ?5, ?6, ?7,
                ?8, ?9, ?10, ?11, ?12,
                ?13, ?14, ?15, ?16, ?17
            )",
            params![
                rec.ts,
                rec.tool,
                rec.provider_id,
                rec.model,
                rec.key_mask,
                rec.protocol,
                if rec.stream { 1_i64 } else { 0_i64 },
                rec.status,
                rec.latency_ms,
                rec.input as i64,
                rec.cached_input as i64,
                rec.cache_write as i64,
                rec.output as i64,
                rec.reasoning as i64,
                rec.cost,
                rec.currency,
                rec.error,
            ],
        )
        .map_err(|e| format!("Failed to insert request record: {e}"))?;

        let id = conn.last_insert_rowid();
        Ok(RequestRecord {
            id,
            ts: rec.ts,
            tool: rec.tool.clone(),
            provider_id: rec.provider_id.clone(),
            model: rec.model.clone(),
            key_mask: rec.key_mask.clone(),
            protocol: rec.protocol.clone(),
            stream: rec.stream,
            status: rec.status,
            latency_ms: rec.latency_ms,
            input: rec.input,
            cached_input: rec.cached_input,
            cache_write: rec.cache_write,
            output: rec.output,
            reasoning: rec.reasoning,
            cost: rec.cost,
            currency: rec.currency.clone(),
            error: rec.error.clone(),
        })
    }

    /// List request records ordered newest-first with optional cursor and filters.
    pub fn list_requests(&self, params: &ListRequestsParams) -> Result<Vec<RequestRecord>, String> {
        let limit = params.limit.unwrap_or(50).clamp(1, 500) as i64;
        let mut conditions = Vec::new();
        let mut values: Vec<Value> = Vec::new();

        if let Some(before) = params.before {
            conditions.push("id < ?");
            values.push(Value::Integer(before));
        }
        if let Some(provider_id) = params.provider_id.as_deref().filter(|s| !s.is_empty()) {
            conditions.push("provider_id = ?");
            values.push(Value::Text(provider_id.to_string()));
        }
        if let Some(tool) = params.tool.as_deref().filter(|s| !s.is_empty()) {
            conditions.push("tool = ?");
            values.push(Value::Text(tool.to_string()));
        }

        let mut sql = String::from(
            "SELECT id, ts, tool, provider_id, model, key_mask, protocol, stream,
                    status, latency_ms, input, cached_input, cache_write,
                    output, reasoning, cost, currency, error
             FROM requests",
        );
        if !conditions.is_empty() {
            sql.push_str(" WHERE ");
            sql.push_str(&conditions.join(" AND "));
        }
        sql.push_str(" ORDER BY id DESC LIMIT ?");
        values.push(Value::Integer(limit));

        let conn = self.lock_conn();
        let mut stmt = conn
            .prepare(&sql)
            .map_err(|e| format!("Failed to prepare list_requests query: {e}"))?;
        let rows = stmt
            .query_map(params_from_iter(values.iter()), row_to_request_record)
            .map_err(|e| format!("Failed to query requests: {e}"))?;

        let mut out = Vec::new();
        for row in rows {
            out.push(row.map_err(|e| format!("Failed to read request row: {e}"))?);
        }
        Ok(out)
    }

    /// Aggregate overview metrics strictly grouped by currency for `today`, `7d`, or `30d`.
    pub fn get_overview(&self, range: &str) -> Result<Overview, String> {
        let (canonical_range, since_ts) = range_start_ts(range)?;
        let conn = self.lock_conn();

        let (total_requests, total_errors, last_request_ts): (u64, u64, Option<i64>) = conn
            .query_row(
                "SELECT
                    COUNT(*),
                    COALESCE(SUM(CASE WHEN status >= 400 OR error IS NOT NULL THEN 1 ELSE 0 END), 0),
                    MAX(ts)
                 FROM requests
                 WHERE ts >= ?1",
                params![since_ts],
                |row| {
                    Ok((
                        row.get::<_, i64>(0)?.max(0) as u64,
                        row.get::<_, i64>(1)?.max(0) as u64,
                        row.get::<_, Option<i64>>(2)?,
                    ))
                },
            )
            .map_err(|e| format!("Failed to aggregate overview summary: {e}"))?;

        let totals_by_currency = {
            let mut stmt = conn
                .prepare(
                    "SELECT currency,
                            COALESCE(SUM(cost), 0.0),
                            COUNT(*),
                            COALESCE(SUM(input), 0),
                            COALESCE(SUM(cached_input), 0),
                            COALESCE(SUM(cache_write), 0),
                            COALESCE(SUM(output), 0),
                            COALESCE(SUM(reasoning), 0)
                     FROM requests
                     WHERE ts >= ?1
                     GROUP BY currency
                     ORDER BY COALESCE(SUM(cost), 0.0) DESC, currency ASC",
                )
                .map_err(|e| format!("Failed to prepare totals_by_currency query: {e}"))?;
            let rows = stmt
                .query_map(params![since_ts], |row| {
                    Ok(CurrencyTotal {
                        currency: row.get(0)?,
                        cost: row.get(1)?,
                        requests: row.get::<_, i64>(2)?.max(0) as u64,
                        input: row.get::<_, i64>(3)?.max(0) as u64,
                        cached_input: row.get::<_, i64>(4)?.max(0) as u64,
                        cache_write: row.get::<_, i64>(5)?.max(0) as u64,
                        output: row.get::<_, i64>(6)?.max(0) as u64,
                        reasoning: row.get::<_, i64>(7)?.max(0) as u64,
                    })
                })
                .map_err(|e| format!("Failed to query totals_by_currency: {e}"))?;
            collect_rows(rows)?
        };

        let by_tool = {
            let mut stmt = conn
                .prepare(
                    "SELECT tool, currency,
                            COALESCE(SUM(cost), 0.0),
                            COUNT(*),
                            COALESCE(SUM(input), 0),
                            COALESCE(SUM(output), 0)
                     FROM requests
                     WHERE ts >= ?1
                     GROUP BY tool, currency
                     ORDER BY COALESCE(SUM(cost), 0.0) DESC, COUNT(*) DESC",
                )
                .map_err(|e| format!("Failed to prepare by_tool query: {e}"))?;
            let rows = stmt
                .query_map(params![since_ts], |row| {
                    Ok(ToolBreakdown {
                        tool: row.get(0)?,
                        currency: row.get(1)?,
                        cost: row.get(2)?,
                        requests: row.get::<_, i64>(3)?.max(0) as u64,
                        input: row.get::<_, i64>(4)?.max(0) as u64,
                        output: row.get::<_, i64>(5)?.max(0) as u64,
                    })
                })
                .map_err(|e| format!("Failed to query by_tool: {e}"))?;
            collect_rows(rows)?
        };

        let by_provider = {
            let mut stmt = conn
                .prepare(
                    "SELECT provider_id, currency,
                            COALESCE(SUM(cost), 0.0),
                            COUNT(*),
                            COALESCE(SUM(input), 0),
                            COALESCE(SUM(output), 0)
                     FROM requests
                     WHERE ts >= ?1
                     GROUP BY provider_id, currency
                     ORDER BY COALESCE(SUM(cost), 0.0) DESC, COUNT(*) DESC",
                )
                .map_err(|e| format!("Failed to prepare by_provider query: {e}"))?;
            let rows = stmt
                .query_map(params![since_ts], |row| {
                    Ok(ProviderBreakdown {
                        provider_id: row.get(0)?,
                        currency: row.get(1)?,
                        cost: row.get(2)?,
                        requests: row.get::<_, i64>(3)?.max(0) as u64,
                        input: row.get::<_, i64>(4)?.max(0) as u64,
                        output: row.get::<_, i64>(5)?.max(0) as u64,
                    })
                })
                .map_err(|e| format!("Failed to query by_provider: {e}"))?;
            collect_rows(rows)?
        };

        let by_model = {
            let mut stmt = conn
                .prepare(
                    "SELECT model, provider_id, currency,
                            COALESCE(SUM(cost), 0.0),
                            COUNT(*),
                            COALESCE(SUM(input), 0),
                            COALESCE(SUM(output), 0)
                     FROM requests
                     WHERE ts >= ?1
                     GROUP BY model, provider_id, currency
                     ORDER BY COALESCE(SUM(cost), 0.0) DESC, COUNT(*) DESC",
                )
                .map_err(|e| format!("Failed to prepare by_model query: {e}"))?;
            let rows = stmt
                .query_map(params![since_ts], |row| {
                    Ok(ModelBreakdown {
                        model: row.get(0)?,
                        provider_id: row.get(1)?,
                        currency: row.get(2)?,
                        cost: row.get(3)?,
                        requests: row.get::<_, i64>(4)?.max(0) as u64,
                        input: row.get::<_, i64>(5)?.max(0) as u64,
                        output: row.get::<_, i64>(6)?.max(0) as u64,
                    })
                })
                .map_err(|e| format!("Failed to query by_model: {e}"))?;
            collect_rows(rows)?
        };

        let daily = {
            let mut stmt = conn
                .prepare(
                    "SELECT strftime('%Y-%m-%d', ts, 'unixepoch', 'localtime') AS day,
                            currency,
                            COALESCE(SUM(cost), 0.0),
                            COUNT(*),
                            COALESCE(SUM(input), 0),
                            COALESCE(SUM(cached_input), 0),
                            COALESCE(SUM(cache_write), 0),
                            COALESCE(SUM(output), 0),
                            COALESCE(SUM(reasoning), 0)
                     FROM requests
                     WHERE ts >= ?1
                     GROUP BY day, currency
                     ORDER BY day ASC, currency ASC",
                )
                .map_err(|e| format!("Failed to prepare daily query: {e}"))?;
            let rows = stmt
                .query_map(params![since_ts], |row| {
                    Ok(DailyBucket {
                        date: row.get(0)?,
                        currency: row.get(1)?,
                        cost: row.get(2)?,
                        requests: row.get::<_, i64>(3)?.max(0) as u64,
                        input: row.get::<_, i64>(4)?.max(0) as u64,
                        cached_input: row.get::<_, i64>(5)?.max(0) as u64,
                        cache_write: row.get::<_, i64>(6)?.max(0) as u64,
                        output: row.get::<_, i64>(7)?.max(0) as u64,
                        reasoning: row.get::<_, i64>(8)?.max(0) as u64,
                    })
                })
                .map_err(|e| format!("Failed to query daily breakdown: {e}"))?;
            collect_rows(rows)?
        };

        Ok(Overview {
            range: canonical_range.to_string(),
            since_ts,
            total_requests,
            total_errors,
            last_request_ts,
            totals_by_currency,
            by_tool,
            by_provider,
            by_model,
            daily,
        })
    }

    /// Export requests within `range` (`today`, `7d`, `30d`) as RFC 4180 CSV.
    pub fn export_csv(&self, range: &str) -> Result<String, String> {
        let (_canonical, since_ts) = range_start_ts(range)?;
        let conn = self.lock_conn();
        let mut stmt = conn
            .prepare(
                "SELECT id, ts, tool, provider_id, model, key_mask, protocol, stream,
                        status, latency_ms, input, cached_input, cache_write,
                        output, reasoning, cost, currency, error
                 FROM requests
                 WHERE ts >= ?1
                 ORDER BY ts ASC, id ASC",
            )
            .map_err(|e| format!("Failed to prepare export_csv query: {e}"))?;

        let rows = stmt
            .query_map(params![since_ts], row_to_request_record)
            .map_err(|e| format!("Failed to query requests for CSV export: {e}"))?;

        let mut csv = String::from(
            "id,ts,time,tool,provider_id,model,key_mask,protocol,stream,status,latency_ms,input,cached_input,cache_write,output,reasoning,cost,currency,error\n",
        );

        for row in rows {
            let r = row.map_err(|e| format!("Failed to read CSV row: {e}"))?;
            let time_str = DateTime::from_timestamp(r.ts, 0)
                .map(|dt| dt.with_timezone(&Local).format("%Y-%m-%d %H:%M:%S").to_string())
                .unwrap_or_default();
            let line = format!(
                "{},{},{},{},{},{},{},{},{},{},{},{},{},{},{},{},{},{},{}\n",
                r.id,
                r.ts,
                csv_escape(&time_str),
                csv_escape(&r.tool),
                csv_escape(&r.provider_id),
                csv_escape(&r.model),
                csv_escape(&r.key_mask),
                csv_escape(&r.protocol),
                if r.stream { 1 } else { 0 },
                r.status,
                r.latency_ms,
                r.input,
                r.cached_input,
                r.cache_write,
                r.output,
                r.reasoning,
                r.cost,
                csv_escape(&r.currency),
                csv_escape(r.error.as_deref().unwrap_or("")),
            );
            csv.push_str(&line);
        }

        Ok(csv)
    }

    /// Insert a balance snapshot and return the stored row with its generated `id`.
    pub fn insert_balance_snapshot(
        &self,
        snap: &NewBalanceSnapshot,
    ) -> Result<BalanceSnapshot, String> {
        let conn = self.lock_conn();
        conn.execute(
            "INSERT INTO balance_snapshots (ts, provider_id, currency, balance, raw_json)
             VALUES (?1, ?2, ?3, ?4, ?5)",
            params![
                snap.ts,
                snap.provider_id,
                snap.currency,
                snap.balance,
                snap.raw_json,
            ],
        )
        .map_err(|e| format!("Failed to insert balance snapshot: {e}"))?;

        let id = conn.last_insert_rowid();
        Ok(BalanceSnapshot {
            id,
            ts: snap.ts,
            provider_id: snap.provider_id.clone(),
            currency: snap.currency.clone(),
            balance: snap.balance,
            raw_json: snap.raw_json.clone(),
        })
    }

    /// Return the latest balance snapshot for each provider.
    pub fn get_latest_balances(&self) -> Result<Vec<BalanceSnapshot>, String> {
        let conn = self.lock_conn();
        let mut stmt = conn
            .prepare(
                "SELECT b.id, b.ts, b.provider_id, b.currency, b.balance, b.raw_json
                 FROM balance_snapshots b
                 INNER JOIN (
                     SELECT provider_id, MAX(id) AS max_id
                     FROM balance_snapshots
                     GROUP BY provider_id
                 ) latest ON b.id = latest.max_id
                 ORDER BY b.provider_id ASC",
            )
            .map_err(|e| format!("Failed to prepare get_latest_balances query: {e}"))?;
        let rows = stmt
            .query_map([], row_to_balance_snapshot)
            .map_err(|e| format!("Failed to query latest balances: {e}"))?;
        collect_rows(rows)
    }

    /// Return recent balance history for a single provider (newest first).
    #[allow(dead_code)]
    pub fn get_balance_history(
        &self,
        provider_id: &str,
        limit: u32,
    ) -> Result<Vec<BalanceSnapshot>, String> {
        let conn = self.lock_conn();
        let mut stmt = conn
            .prepare(
                "SELECT id, ts, provider_id, currency, balance, raw_json
                 FROM balance_snapshots
                 WHERE provider_id = ?1
                 ORDER BY ts DESC, id DESC
                 LIMIT ?2",
            )
            .map_err(|e| format!("Failed to prepare get_balance_history query: {e}"))?;
        let rows = stmt
            .query_map(params![provider_id, limit.clamp(1, 500) as i64], row_to_balance_snapshot)
            .map_err(|e| format!("Failed to query balance history: {e}"))?;
        collect_rows(rows)
    }
}

fn row_to_request_record(row: &Row<'_>) -> rusqlite::Result<RequestRecord> {
    Ok(RequestRecord {
        id: row.get(0)?,
        ts: row.get(1)?,
        tool: row.get(2)?,
        provider_id: row.get(3)?,
        model: row.get(4)?,
        key_mask: row.get(5)?,
        protocol: row.get(6)?,
        stream: row.get::<_, i64>(7)? != 0,
        status: row.get(8)?,
        latency_ms: row.get(9)?,
        input: row.get::<_, i64>(10)?.max(0) as u64,
        cached_input: row.get::<_, i64>(11)?.max(0) as u64,
        cache_write: row.get::<_, i64>(12)?.max(0) as u64,
        output: row.get::<_, i64>(13)?.max(0) as u64,
        reasoning: row.get::<_, i64>(14)?.max(0) as u64,
        cost: row.get(15)?,
        currency: row.get(16)?,
        error: row.get(17)?,
    })
}

fn row_to_balance_snapshot(row: &Row<'_>) -> rusqlite::Result<BalanceSnapshot> {
    Ok(BalanceSnapshot {
        id: row.get(0)?,
        ts: row.get(1)?,
        provider_id: row.get(2)?,
        currency: row.get(3)?,
        balance: row.get(4)?,
        raw_json: row.get(5)?,
    })
}

fn collect_rows<T>(
    rows: rusqlite::MappedRows<'_, impl FnMut(&Row<'_>) -> rusqlite::Result<T>>,
) -> Result<Vec<T>, String> {
    let mut out = Vec::new();
    for row in rows {
        out.push(row.map_err(|e| format!("Failed to read row: {e}"))?);
    }
    Ok(out)
}

fn range_start_ts(range: &str) -> Result<(&'static str, i64), String> {
    let (canonical, days_back) = match range {
        "today" => ("today", 0_i64),
        "7d" => ("7d", 6_i64),
        "30d" => ("30d", 29_i64),
        other => {
            return Err(format!(
                "Invalid range '{other}'. Expected 'today', '7d', or '30d'."
            ))
        }
    };
    let start_date = Local::now().date_naive() - Duration::days(days_back);
    let ts = start_date
        .and_hms_opt(0, 0, 0)
        .ok_or_else(|| "Failed to compute local start of day".to_string())?
        .and_local_timezone(Local)
        .earliest()
        .ok_or_else(|| "Failed to convert start of day to local timezone".to_string())?
        .timestamp();
    Ok((canonical, ts))
}

fn csv_escape(field: &str) -> String {
    if field.contains([',', '"', '\n', '\r']) {
        format!("\"{}\"", field.replace('"', "\"\""))
    } else {
        field.to_string()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_db_path(name: &str) -> PathBuf {
        std::env::temp_dir().join(format!(
            "tokenmeter_test_{}_{}_{}.db",
            name,
            std::process::id(),
            uuid::Uuid::new_v4()
        ))
    }

    #[test]
    fn sqlite_v2_roundtrip_overview_csv_and_cleanup() {
        let db = temp_db_path("v2");
        let storage = Storage::new(db.clone()).expect("open db");

        // Empty overview returns cleanly.
        let empty = storage.get_overview("today").expect("empty overview");
        assert_eq!(empty.total_requests, 0);
        assert!(empty.totals_by_currency.is_empty());

        let now = Local::now().timestamp();
        let old = (Local::now() - Duration::days(120)).timestamp();

        let r1 = storage
            .insert_request(&NewRequestRecord {
                ts: now,
                tool: "cline".into(),
                provider_id: "deepseek".into(),
                model: "deepseek-flash".into(),
                key_mask: "sk-123…abcd".into(),
                protocol: "openai_chat".into(),
                stream: true,
                status: 200,
                latency_ms: 420,
                input: 1000,
                cached_input: 200,
                cache_write: 0,
                output: 300,
                reasoning: 50,
                cost: 0.01,
                currency: "CNY".into(),
                error: None,
            })
            .expect("insert r1");
        let r2 = storage
            .insert_request(&NewRequestRecord {
                ts: now,
                tool: "aider".into(),
                provider_id: "openai".into(),
                model: "gpt-5".into(),
                key_mask: "sk-999…zzzz".into(),
                protocol: "openai_chat".into(),
                stream: false,
                status: 429,
                latency_ms: 150,
                input: 0,
                cached_input: 0,
                cache_write: 0,
                output: 0,
                reasoning: 0,
                cost: 0.0,
                currency: "USD".into(),
                error: Some("rate limited, retry".into()),
            })
            .expect("insert r2");
        storage
            .insert_request(&NewRequestRecord {
                ts: old,
                tool: "old".into(),
                provider_id: "deepseek".into(),
                model: "old-model".into(),
                key_mask: "sk-old…0000".into(),
                protocol: "openai_chat".into(),
                stream: false,
                status: 200,
                latency_ms: 10,
                input: 10,
                cached_input: 0,
                cache_write: 0,
                output: 5,
                reasoning: 0,
                cost: 0.001,
                currency: "CNY".into(),
                error: None,
            })
            .expect("insert old");

        // Overview separates currencies and counts errors.
        let ov = storage.get_overview("today").expect("overview");
        assert_eq!(ov.total_requests, 2);
        assert_eq!(ov.total_errors, 1);
        assert_eq!(ov.totals_by_currency.len(), 2);

        // Cursor pagination & filtering.
        let page = storage
            .list_requests(&ListRequestsParams {
                limit: Some(10),
                before: Some(r2.id),
                provider_id: Some("deepseek".into()),
                tool: Some("cline".into()),
            })
            .expect("list filtered");
        assert_eq!(page.len(), 1);
        assert_eq!(page[0].id, r1.id);

        // CSV escapes commas.
        let csv = storage.export_csv("today").expect("export csv");
        assert!(csv.contains("\"rate limited, retry\""));

        // Balance snapshot roundtrip.
        storage
            .insert_balance_snapshot(&NewBalanceSnapshot {
                ts: now,
                provider_id: "deepseek".into(),
                currency: "CNY".into(),
                balance: 42.5,
                raw_json: "{\"ok\":true}".into(),
            })
            .expect("insert balance");
        storage
            .insert_balance_snapshot(&NewBalanceSnapshot {
                ts: old,
                provider_id: "old".into(),
                currency: "CNY".into(),
                balance: 1.0,
                raw_json: "{}".into(),
            })
            .expect("insert old balance");
        let latest = storage.get_latest_balances().expect("latest balances");
        assert_eq!(latest.len(), 2);

        // Retention cleanup removes only expired rows.
        let deleted = storage.cleanup_older_than_days(90).expect("cleanup");
        assert_eq!(deleted, 2);

        drop(storage);
        let _ = std::fs::remove_file(db);
    }
}
