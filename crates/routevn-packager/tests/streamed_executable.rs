use std::fs;

use routevn_packager::payload::{
    AppendChunkedPayloadFromFileRequest, AppendChunkedPayloadRequest, PayloadKey, PayloadNonce,
    append_chunked_encrypted_payload, append_chunked_encrypted_payload_from_file,
    read_self_contained_embedded_payload_metadata, read_self_contained_embedded_payload_range,
};

mod common;

use common::{minimal_pe, write_u32};

const CHUNK_SIZE: usize = 64;

fn patterned_bytes(length: usize) -> Vec<u8> {
    (0..length)
        .map(|index| (index.wrapping_mul(31) ^ (index >> 7)) as u8)
        .collect()
}

/// A PE template with a checksum, longer than the 64 KiB that the key mask
/// hashes as the PE headers.
fn large_pe_template() -> Vec<u8> {
    let mut bytes = minimal_pe();
    // CheckSum of the PE32+ optional header, which the key mask hashes as zero.
    write_u32(&mut bytes, 0xd8, 0x1234_5678);
    bytes.extend(patterned_bytes(70_000));
    bytes
}

#[test]
fn streamed_executable_matches_the_in_memory_writer() {
    let temp = tempfile::tempdir().unwrap();
    let key = PayloadKey([0x42; 32]);
    let nonce = PayloadNonce([0x24; 24]);
    let templates = [
        ("empty", Vec::new()),
        ("small", b"fake executable bytes".to_vec()),
        ("pe", large_pe_template()),
    ];

    for (name, template) in templates {
        let template_path = temp.path().join(format!("{name}.exe"));
        fs::write(&template_path, &template).unwrap();

        for length in [0, 1, 63, 64, 65, 300] {
            let plaintext = patterned_bytes(length);
            let input_path = temp.path().join(format!("{name}-{length}.bin"));
            let memory_path = temp.path().join(format!("{name}-{length}-memory.exe"));
            let streamed_path = temp.path().join(format!("{name}-{length}-streamed.exe"));
            fs::write(&input_path, &plaintext).unwrap();

            let memory = append_chunked_encrypted_payload(AppendChunkedPayloadRequest {
                template_path: &template_path,
                output_path: &memory_path,
                payload: &plaintext,
                key,
                nonce,
                chunk_size: CHUNK_SIZE,
            })
            .unwrap();
            let mut progress = Vec::new();
            let streamed = append_chunked_encrypted_payload_from_file(
                AppendChunkedPayloadFromFileRequest {
                    template_path: &template_path,
                    input_path: &input_path,
                    output_path: &streamed_path,
                    key,
                    nonce,
                    chunk_size: CHUNK_SIZE,
                },
                |done, total| progress.push((done, total)),
            )
            .unwrap();

            assert_eq!(
                fs::read(&streamed_path).unwrap(),
                fs::read(&memory_path).unwrap(),
                "{name} template, {length} bytes"
            );
            assert_eq!(streamed.footer, memory.footer, "{name}, {length} bytes");
            if length > 0 {
                assert_eq!(progress.last(), Some(&(length as u64, length as u64)));
            }
            if !template.is_empty() {
                let metadata = read_self_contained_embedded_payload_metadata(&streamed_path)
                    .unwrap_or_else(|error| panic!("{name}, {length} bytes: {error}"));
                assert_eq!(metadata.plaintext_len, length as u64);
                assert_eq!(
                    read_self_contained_embedded_payload_range(&streamed_path, 0, length as u64)
                        .unwrap(),
                    plaintext,
                    "{name}, {length} bytes"
                );
            }
        }
    }
}

#[test]
fn streamed_executable_reports_a_missing_template() {
    let temp = tempfile::tempdir().unwrap();
    let input_path = temp.path().join("package.bin");
    fs::write(&input_path, patterned_bytes(10)).unwrap();

    let error = append_chunked_encrypted_payload_from_file(
        AppendChunkedPayloadFromFileRequest {
            template_path: &temp.path().join("missing.exe"),
            input_path: &input_path,
            output_path: &temp.path().join("out.exe"),
            key: PayloadKey([1; 32]),
            nonce: PayloadNonce([2; 24]),
            chunk_size: CHUNK_SIZE,
        },
        |_, _| {},
    )
    .unwrap_err();

    assert!(error.to_string().contains("missing.exe"), "{error}");
}
