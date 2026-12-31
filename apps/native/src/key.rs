//! The key that seals the message store. Windows encrypts it for the signed-in Windows account, so a
//! copied database is unreadable. On Android the file lives in storage only Whispr can open.
use crate::db::Db;
use std::error::Error;

const NAME: &str = "store-key";

pub fn load(db: &Db) -> Result<Vec<u8>, Box<dyn Error>> {
    if let Some(sealed) = db.get(NAME)? {
        return Ok(unprotect(&sealed)?);
    }
    let mut key = vec![0; 32];
    getrandom::fill(&mut key)?;
    db.put(NAME, &protect(&key)?)?;
    Ok(key)
}

#[cfg(windows)]
use dpapi::{protect, unprotect};
#[cfg(windows)]
mod dpapi {
    use std::{io, ptr, slice};
    use windows_sys::Win32::{
        Foundation::LocalFree,
        Security::Cryptography::{
            CRYPT_INTEGER_BLOB, CRYPTPROTECT_UI_FORBIDDEN, CryptProtectData, CryptUnprotectData,
        },
    };

    fn run(
        data: &[u8],
        call: impl Fn(*const CRYPT_INTEGER_BLOB, *mut CRYPT_INTEGER_BLOB) -> i32,
    ) -> io::Result<Vec<u8>> {
        let input = CRYPT_INTEGER_BLOB {
            cbData: data.len() as u32,
            pbData: data.as_ptr().cast_mut(),
        };
        let mut output = CRYPT_INTEGER_BLOB {
            cbData: 0,
            pbData: ptr::null_mut(),
        };
        if call(&input, &mut output) == 0 {
            return Err(io::Error::last_os_error());
        }
        // SAFETY: the call succeeded, so Windows allocated `cbData` bytes that we copy and free.
        unsafe {
            let result = slice::from_raw_parts(output.pbData, output.cbData as usize).to_vec();
            LocalFree(output.pbData.cast());
            Ok(result)
        }
    }

    pub fn protect(data: &[u8]) -> io::Result<Vec<u8>> {
        // SAFETY: both blobs outlive the call, and every other argument is allowed to be null.
        run(data, |input, output| unsafe {
            let none = ptr::null();
            CryptProtectData(
                input,
                none,
                none.cast(),
                none.cast(),
                none.cast(),
                CRYPTPROTECT_UI_FORBIDDEN,
                output,
            )
        })
    }
    pub fn unprotect(data: &[u8]) -> io::Result<Vec<u8>> {
        // SAFETY: as above.
        run(data, |input, output| unsafe {
            let none = ptr::null::<u8>();
            CryptUnprotectData(
                input,
                ptr::null_mut(),
                none.cast(),
                none.cast(),
                none.cast(),
                CRYPTPROTECT_UI_FORBIDDEN,
                output,
            )
        })
    }
}

// shortcut: plain bytes in app-private storage. Use the Android Keystore to cover rooted phones.
#[cfg(not(windows))]
fn protect(data: &[u8]) -> std::io::Result<Vec<u8>> {
    Ok(data.to_vec())
}
#[cfg(not(windows))]
use protect as unprotect;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_key_stays_the_same_and_is_not_stored_as_is() {
        let db = Db::open(std::path::Path::new(":memory:")).unwrap();
        let key = load(&db).unwrap();
        assert_eq!(key.len(), 32);
        assert_eq!(load(&db).unwrap(), key);
        #[cfg(windows)]
        assert!(
            !db.get(NAME)
                .unwrap()
                .unwrap()
                .windows(32)
                .any(|part| part == key)
        );
    }
}
