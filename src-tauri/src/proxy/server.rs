use crate::models::ProxyStatus;
use crate::proxy::handler::{proxy_handler, proxy_handler_no_rest, ProxyContext};
use axum::{routing::any, Router};
use std::net::SocketAddr;
use std::sync::Arc;
use tokio::net::TcpListener;
use tokio::sync::{oneshot, Mutex};
use tokio::task::JoinHandle;

/// Build the Axum router handling `/{tool}/{provider}` and `/{tool}/{provider}/*rest`.
pub fn build_router(ctx: Arc<ProxyContext>) -> Router {
    Router::new()
        .route("/:tool/:provider/*rest", any(proxy_handler))
        .route("/:tool/:provider", any(proxy_handler_no_rest))
        .with_state(ctx)
}

/// Handle to a running local HTTP proxy listener.
pub struct ProxyHandle {
    port: u16,
    shutdown_tx: Option<oneshot::Sender<()>>,
    task: JoinHandle<()>,
}

impl ProxyHandle {
    pub fn port(&self) -> u16 {
        self.port
    }

    /// Gracefully stop the proxy server and wait until the socket is released.
    pub async fn stop(mut self) {
        if let Some(tx) = self.shutdown_tx.take() {
            let _ = tx.send(());
        }
        let _ = self.task.await;
    }
}

/// Bind exclusively to `127.0.0.1:{port}` and serve requests until stopped.
/// Pass `port = 0` in tests to bind an ephemeral port; read the bound port from `handle.port()`.
pub async fn start_proxy_listener(
    port: u16,
    ctx: Arc<ProxyContext>,
) -> Result<ProxyHandle, String> {
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    let listener = TcpListener::bind(addr)
        .await
        .map_err(|e| format!("Failed to bind proxy on {addr}: {e}"))?;
    let bound_port = listener
        .local_addr()
        .map_err(|e| format!("Failed to read bound proxy address: {e}"))?
        .port();

    let router = build_router(ctx);
    let (shutdown_tx, shutdown_rx) = oneshot::channel::<()>();

    let task = tokio::spawn(async move {
        let server = axum::serve(listener, router).with_graceful_shutdown(async move {
            let _ = shutdown_rx.await;
        });
        if let Err(e) = server.await {
            log::error!("Proxy server terminated with error: {e}");
        }
    });

    log::info!("TokenMeter local proxy listening on http://127.0.0.1:{bound_port}");
    Ok(ProxyHandle {
        port: bound_port,
        shutdown_tx: Some(shutdown_tx),
        task,
    })
}

/// Manages lifecycle (start / stop / restart) of the single local proxy instance.
pub struct ProxyManager {
    handle: Mutex<Option<ProxyHandle>>,
}

impl ProxyManager {
    pub fn new() -> Self {
        Self {
            handle: Mutex::new(None),
        }
    }

    #[allow(dead_code)]
    pub async fn stop(&self) {
        let prev = self.handle.lock().await.take();
        if let Some(h) = prev {
            h.stop().await;
        }
    }

    /// Stop any running listener and start a new one on `127.0.0.1:{port}` if `enabled`.
    pub async fn restart(
        &self,
        enabled: bool,
        port: u16,
        ctx: Arc<ProxyContext>,
    ) -> ProxyStatus {
        let mut guard = self.handle.lock().await;
        if let Some(prev) = guard.take() {
            prev.stop().await;
        }

        if !enabled {
            return ProxyStatus {
                running: false,
                port,
                error: None,
            };
        }

        match start_proxy_listener(port, ctx).await {
            Ok(h) => {
                let bound_port = h.port();
                *guard = Some(h);
                ProxyStatus {
                    running: true,
                    port: bound_port,
                    error: None,
                }
            }
            Err(e) => {
                log::error!("{e}");
                ProxyStatus {
                    running: false,
                    port,
                    error: Some(e),
                }
            }
        }
    }
}

impl Default for ProxyManager {
    fn default() -> Self {
        Self::new()
    }
}
