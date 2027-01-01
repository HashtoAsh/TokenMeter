use keyring::{Entry, Error as KeyringError};

pub const SERVICE_NAME: &str = "TokenMeter";

/// Format the Credential Manager account key for a provider's balance API key.
pub fn balance_account_key(provider_id: &str) -> String {
    format!("balance:{}", provider_id.trim())
}

/// Minimal abstraction over OS secret storage so unit tests stay isolated
/// from the real Windows Credential Manager.
pub trait SecretStore: Send + Sync {
    fn set_secret(&self, service: &str, account: &str, secret: &str) -> Result<(), String>;
    fn get_secret(&self, service: &str, account: &str) -> Result<Option<String>, String>;
    fn delete_secret(&self, service: &str, account: &str) -> Result<(), String>;
}

/// Production secret store backed by Windows Credential Manager via `keyring` v3.
#[derive(Debug, Default, Clone, Copy)]
pub struct KeyringSecretStore;

impl SecretStore for KeyringSecretStore {
    fn set_secret(&self, service: &str, account: &str, secret: &str) -> Result<(), String> {
        let entry = Entry::new(service, account)
            .map_err(|e| format!("Failed to open credential entry for {account}: {e}"))?;
        entry
            .set_password(secret)
            .map_err(|e| format!("Failed to store credential for {account}: {e}"))
    }

    fn get_secret(&self, service: &str, account: &str) -> Result<Option<String>, String> {
        let entry = Entry::new(service, account)
            .map_err(|e| format!("Failed to open credential entry for {account}: {e}"))?;
        match entry.get_password() {
            Ok(val) => Ok(Some(val)),
            Err(KeyringError::NoEntry) => Ok(None),
            Err(e) => Err(format!("Failed to read credential for {account}: {e}")),
        }
    }

    fn delete_secret(&self, service: &str, account: &str) -> Result<(), String> {
        let entry = Entry::new(service, account)
            .map_err(|e| format!("Failed to open credential entry for {account}: {e}"))?;
        match entry.delete_credential() {
            Ok(()) | Err(KeyringError::NoEntry) => Ok(()),
            Err(e) => Err(format!("Failed to delete credential for {account}: {e}")),
        }
    }
}

fn validate_provider_id(provider_id: &str) -> Result<&str, String> {
    let trimmed = provider_id.trim();
    if trimmed.is_empty() {
        return Err("Provider ID 不能为空".to_string());
    }
    Ok(trimmed)
}

pub fn set_balance_key_with(
    store: &dyn SecretStore,
    provider_id: &str,
    key: &str,
) -> Result<(), String> {
    let id = validate_provider_id(provider_id)?;
    let trimmed_key = key.trim();
    if trimmed_key.is_empty() {
        return Err("余额查询 API Key 不能为空".to_string());
    }
    let account = balance_account_key(id);
    store.set_secret(SERVICE_NAME, &account, trimmed_key)
}

pub fn get_balance_key_with(
    store: &dyn SecretStore,
    provider_id: &str,
) -> Result<Option<String>, String> {
    let id = validate_provider_id(provider_id)?;
    let account = balance_account_key(id);
    match store.get_secret(SERVICE_NAME, &account)? {
        Some(val) => {
            let trimmed = val.trim();
            if trimmed.is_empty() {
                Ok(None)
            } else {
                Ok(Some(trimmed.to_string()))
            }
        }
        None => Ok(None),
    }
}

pub fn clear_balance_key_with(store: &dyn SecretStore, provider_id: &str) -> Result<(), String> {
    let id = validate_provider_id(provider_id)?;
    let account = balance_account_key(id);
    store.delete_secret(SERVICE_NAME, &account)
}

#[allow(dead_code)]
pub fn has_balance_key_with(store: &dyn SecretStore, provider_id: &str) -> bool {
    matches!(get_balance_key_with(store, provider_id), Ok(Some(_)))
}

/// Store a provider's balance API key in Windows Credential Manager.
/// Never logs or writes the raw key to disk or SQLite.
pub fn set_balance_key(provider_id: &str, key: &str) -> Result<(), String> {
    set_balance_key_with(&KeyringSecretStore, provider_id, key)
}

/// Retrieve a provider's balance API key from Windows Credential Manager.
#[allow(dead_code)]
pub fn get_balance_key(provider_id: &str) -> Result<Option<String>, String> {
    get_balance_key_with(&KeyringSecretStore, provider_id)
}

/// Delete a provider's balance API key from Windows Credential Manager.
pub fn clear_balance_key(provider_id: &str) -> Result<(), String> {
    clear_balance_key_with(&KeyringSecretStore, provider_id)
}

/// Check whether a provider has a non-empty balance API key stored.
#[allow(dead_code)]
pub fn has_balance_key(provider_id: &str) -> bool {
    has_balance_key_with(&KeyringSecretStore, provider_id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;
    use std::sync::Mutex;

    #[derive(Default)]
    struct MockSecretStore {
        entries: Mutex<HashMap<(String, String), String>>,
        fail_next: Mutex<Option<String>>,
    }

    impl SecretStore for MockSecretStore {
        fn set_secret(&self, service: &str, account: &str, secret: &str) -> Result<(), String> {
            if let Some(msg) = self.fail_next.lock().unwrap().take() {
                return Err(msg);
            }
            self.entries
                .lock()
                .unwrap()
                .insert((service.to_string(), account.to_string()), secret.to_string());
            Ok(())
        }

        fn get_secret(&self, service: &str, account: &str) -> Result<Option<String>, String> {
            if let Some(msg) = self.fail_next.lock().unwrap().take() {
                return Err(msg);
            }
            Ok(self
                .entries
                .lock()
                .unwrap()
                .get(&(service.to_string(), account.to_string()))
                .cloned())
        }

        fn delete_secret(&self, service: &str, account: &str) -> Result<(), String> {
            if let Some(msg) = self.fail_next.lock().unwrap().take() {
                return Err(msg);
            }
            self.entries
                .lock()
                .unwrap()
                .remove(&(service.to_string(), account.to_string()));
            Ok(())
        }
    }

    #[test]
    fn mock_secret_store_roundtrip_and_isolation() {
        let store = MockSecretStore::default();

        assert!(!has_balance_key_with(&store, "deepseek"));
        assert_eq!(get_balance_key_with(&store, "deepseek").unwrap(), None);

        set_balance_key_with(&store, " deepseek ", "  sk-demo-1234  ").unwrap();
        set_balance_key_with(&store, "kimi", "sk-kimi-5678").unwrap();

        assert!(has_balance_key_with(&store, "deepseek"));
        assert_eq!(
            get_balance_key_with(&store, "deepseek").unwrap().as_deref(),
            Some("sk-demo-1234")
        );
        assert_eq!(
            get_balance_key_with(&store, "kimi").unwrap().as_deref(),
            Some("sk-kimi-5678")
        );

        let entries = store.entries.lock().unwrap();
        assert!(entries.contains_key(&("TokenMeter".to_string(), "balance:deepseek".to_string())));
        assert!(entries.contains_key(&("TokenMeter".to_string(), "balance:kimi".to_string())));
        drop(entries);

        clear_balance_key_with(&store, "deepseek").unwrap();
        assert!(!has_balance_key_with(&store, "deepseek"));
        assert!(has_balance_key_with(&store, "kimi"));

        // Clearing an already-absent key is idempotent.
        clear_balance_key_with(&store, "deepseek").unwrap();
    }

    #[test]
    fn validation_and_error_propagation_never_leak_key() {
        let store = MockSecretStore::default();
        let secret = "sk-super-secret-value-9999";

        assert!(set_balance_key_with(&store, "", secret).is_err());
        assert!(set_balance_key_with(&store, "   ", secret).is_err());
        assert!(set_balance_key_with(&store, "deepseek", "").is_err());
        assert!(set_balance_key_with(&store, "deepseek", "   ").is_err());
        assert!(get_balance_key_with(&store, "").is_err());
        assert!(clear_balance_key_with(&store, "").is_err());

        *store.fail_next.lock().unwrap() = Some("credential store locked".to_string());
        let err = set_balance_key_with(&store, "deepseek", secret).unwrap_err();
        assert!(err.contains("locked"));
        assert!(!err.contains(secret));
    }

    /// Isolated opt-in test for the real Windows Credential Manager.
    /// Run manually with: `cargo test --offline -- --ignored real_windows_credential_manager_roundtrip`
    #[test]
    #[ignore]
    fn real_windows_credential_manager_roundtrip() {
        let provider = format!("__tokenmeter_test_{}", uuid::Uuid::new_v4());
        let test_secret = "tm-synthetic-test-key-not-real";

        set_balance_key(&provider, test_secret).expect("store test secret");
        assert!(has_balance_key(&provider));
        assert_eq!(
            get_balance_key(&provider).expect("read test secret").as_deref(),
            Some(test_secret)
        );
        clear_balance_key(&provider).expect("delete test secret");
        assert!(!has_balance_key(&provider));
    }
}
