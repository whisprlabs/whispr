//! The message store. Everything arrives here already encrypted, so this file only knows names,
//! conversation ids and sort order.
use rusqlite::{Connection, OptionalExtension, params};
use serde::Deserialize;
use std::{error::Error, path::Path};

pub struct Db(Connection);

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Change {
    set: Vec<(String, usize)>,
    delete: Vec<String>,
    messages: Vec<(String, String, f64, usize)>,
    delete_messages: Vec<String>,
}

/// Takes the next `length` bytes, or fails instead of storing half a record.
fn take<'a>(bytes: &mut &'a [u8], length: usize) -> Result<&'a [u8], &'static str> {
    let (part, rest) = bytes.split_at_checked(length).ok_or("Incomplete write")?;
    *bytes = rest;
    Ok(part)
}

/// Several records in one answer: each one's length, then its bytes.
fn pack(records: impl Iterator<Item = rusqlite::Result<Vec<u8>>>) -> rusqlite::Result<Vec<u8>> {
    let mut packed = Vec::new();
    for record in records {
        let record = record?;
        packed.extend((record.len() as u32).to_le_bytes());
        packed.extend(record);
    }
    Ok(packed)
}

impl Db {
    pub fn open(path: &Path) -> rusqlite::Result<Self> {
        let connection = Connection::open(path)?;
        // FULL waits for the disk, so a power cut can't bring back keys that were already used.
        connection.execute_batch(
            "pragma journal_mode = wal;
             pragma synchronous = full;
             pragma secure_delete = on;
             create table if not exists entries (name text primary key, data blob not null);
             create table if not exists messages (
               id text primary key, conversation text not null, sort real not null,
               data blob not null
             );
             create index if not exists timeline on messages (conversation, sort);",
        )?;
        Ok(Self(connection))
    }

    pub fn get(&self, name: &str) -> rusqlite::Result<Option<Vec<u8>>> {
        self.0
            .prepare_cached("select data from entries where name = ?")?
            .query_row([name], |row| row.get(0))
            .optional()
    }

    pub fn put(&self, name: &str, data: &[u8]) -> rusqlite::Result<usize> {
        self.0.execute(
            "insert or replace into entries values (?, ?)",
            params![name, data],
        )
    }

    pub fn names(&self, prefix: &str) -> rusqlite::Result<Vec<String>> {
        self.0
            .prepare_cached("select name from entries where substr(name, 1, length(?1)) = ?1")?
            .query_map([prefix], |row| row.get(0))?
            .collect()
    }

    /// The frame is the length of a JSON header, the header, then every record it names in order.
    pub fn write(&mut self, mut frame: &[u8]) -> Result<(), Box<dyn Error>> {
        let length = u32::from_le_bytes(take(&mut frame, 4)?.try_into()?);
        let change: Change = serde_json::from_slice(take(&mut frame, length as usize)?)?;
        let tx = self.0.transaction()?;
        for (name, length) in &change.set {
            let data = take(&mut frame, *length)?;
            tx.prepare_cached("insert or replace into entries values (?, ?)")?
                .execute(params![name, data])?;
        }
        for name in &change.delete {
            tx.prepare_cached("delete from entries where name = ?")?
                .execute([name])?;
        }
        for (id, conversation, sort, length) in &change.messages {
            let data = take(&mut frame, *length)?;
            tx.prepare_cached("insert or replace into messages values (?, ?, ?, ?)")?
                .execute(params![id, conversation, sort, data])?;
        }
        for id in &change.delete_messages {
            tx.prepare_cached("delete from messages where id = ?")?
                .execute([id])?;
        }
        Ok(tx.commit()?)
    }

    pub fn message(&self, id: &str) -> rusqlite::Result<Option<Vec<u8>>> {
        self.0
            .prepare_cached("select data from messages where id = ?")?
            .query_row([id], |row| row.get(0))
            .optional()
    }

    /// Newest first. No `before` means from the end, and no `limit` means all of them.
    pub fn messages(
        &self,
        conversation: &str,
        before: Option<f64>,
        limit: Option<i64>,
    ) -> rusqlite::Result<Vec<u8>> {
        pack(
            self.0
                .prepare_cached(
                    "select data from messages where conversation = ? and sort < ?
                     order by sort desc limit ?",
                )?
                .query_map(
                    params![
                        conversation,
                        before.unwrap_or(f64::INFINITY),
                        limit.unwrap_or(-1)
                    ],
                    |row| row.get(0),
                )?,
        )
    }

    pub fn all_messages(&self) -> rusqlite::Result<Vec<u8>> {
        pack(
            self.0
                .prepare_cached("select data from messages")?
                .query_map([], |row| row.get(0))?,
        )
    }

    /// Forgets the account, but keeps the key that new records are sealed with.
    pub fn clear(&self) -> rusqlite::Result<()> {
        self.0.execute_batch(
            "begin; delete from entries where name not in ('store-key', 'session');
             delete from messages; commit;",
        )
    }

    pub fn size(&self) -> rusqlite::Result<i64> {
        self.0.query_row(
            "select page_count * page_size from pragma_page_count, pragma_page_size",
            [],
            |row| row.get(0),
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn frame(header: &str, records: &[&[u8]]) -> Vec<u8> {
        let length = (header.len() as u32).to_le_bytes();
        [&length, header.as_bytes(), &records.concat()].concat()
    }

    #[test]
    fn keeps_everything_after_a_restart_and_pages_newest_first() {
        let path = std::env::temp_dir().join(format!("whispr-{}.db", std::process::id()));
        let header = r#"{"set":[["group:a",3],["file:1",2]],"delete":[],"deleteMessages":[],
            "messages":[["m1","a",1.0,1],["m2","a",2.5,1],["m3","a",1e15,1],["m4","b",9.0,1]]}"#;
        let mut db = Db::open(&path).unwrap();
        db.write(&frame(
            header,
            &[b"abc", b"\x00\x01", b"1", b"2", b"3", b"4"],
        ))
        .unwrap();
        drop(db);

        let db = Db::open(&path).unwrap();
        assert_eq!(db.get("group:a").unwrap().unwrap(), b"abc");
        assert_eq!(db.names("file:").unwrap(), ["file:1"]);
        assert_eq!(db.message("m4").unwrap().unwrap(), b"4");
        assert_eq!(
            db.messages("a", None, None).unwrap(),
            b"\x01\0\0\x003\x01\0\0\x002\x01\0\0\x001"
        );
        assert_eq!(
            db.messages("a", Some(2.5), Some(1)).unwrap(),
            b"\x01\0\0\x001"
        );
        db.clear().unwrap();
        assert!(db.all_messages().unwrap().is_empty() && db.names("").unwrap().is_empty());
        drop(db);
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn an_incomplete_write_changes_nothing() {
        let mut db = Db::open(Path::new(":memory:")).unwrap();
        let header = r#"{"set":[["a",1],["b",5]],"delete":[],"messages":[],"deleteMessages":[]}"#;
        assert!(db.write(&frame(header, &[b"1", b"2"])).is_err());
        assert!(db.names("").unwrap().is_empty());
    }
}
