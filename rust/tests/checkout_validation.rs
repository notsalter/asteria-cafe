use asteria_cafe_rust::checkout::{
    OrderError, OrderType, ValidOrder, canonical_request, tax_for, validate_order,
};
use serde_json::json;

fn key() -> String {
    "abcdefghijklmnop".to_string()
}

fn order(value: serde_json::Value) -> Result<ValidOrder, OrderError> {
    validate_order(&value)
}

fn base() -> serde_json::Value {
    json!({
        "customer_name": "Sari",
        "order_type": "takeaway",
        "idempotency_key": key(),
        "items": [{"id": "kopi-susu", "quantity": 2}],
    })
}

#[test]
fn accepts_a_minimal_takeaway_order() {
    let parsed = order(base()).expect("valid order");
    assert_eq!(parsed.customer_name, "Sari");
    assert_eq!(parsed.order_type, OrderType::Takeaway);
    assert_eq!(parsed.table_number, None);
    assert_eq!(parsed.items.len(), 1);
    assert_eq!(parsed.items[0].id, "kopi-susu");
    assert_eq!(parsed.items[0].quantity, 2);
}

#[test]
fn trims_surrounding_whitespace_from_names() {
    let mut value = base();
    value["customer_name"] = json!("  Sari  ");
    assert_eq!(order(value).unwrap().customer_name, "Sari");
}

#[test]
fn rejects_invalid_names() {
    for name in [
        json!(""),
        json!("   "),
        json!("A".repeat(81)),
        json!("Sari\u{0}"),
    ] {
        let mut value = base();
        value["customer_name"] = name;
        assert_eq!(
            order(value).unwrap_err(),
            OrderError::Unprocessable("Nama harus berisi 1–80 karakter.".into())
        );
    }
    let mut value = base();
    value["customer_name"] = json!(null);
    assert_eq!(
        order(value).unwrap_err(),
        OrderError::Unprocessable("Nama diperlukan.".into())
    );
}

#[test]
fn accepts_eighty_unicode_characters_and_counts_characters_not_bytes() {
    let mut value = base();
    value["customer_name"] = json!("é".repeat(80));
    assert_eq!(order(value).unwrap().customer_name, "é".repeat(80));
}

#[test]
fn enforces_order_type_and_table_rules() {
    let mut value = base();
    value["order_type"] = json!("delivery");
    assert_eq!(
        order(value).unwrap_err(),
        OrderError::Unprocessable("Jenis pesanan tidak valid.".into())
    );

    let mut dine_in = base();
    dine_in["order_type"] = json!("dine-in");
    assert_eq!(
        order(dine_in.clone()).unwrap_err(),
        OrderError::Unprocessable("Nomor meja harus 1–50.".into())
    );

    for table in [json!(0), json!(51), json!("3"), json!(3.5)] {
        let mut value = dine_in.clone();
        value["table_number"] = table;
        assert_eq!(
            order(value).unwrap_err(),
            OrderError::Unprocessable("Nomor meja harus 1–50.".into())
        );
    }

    dine_in["table_number"] = json!(12);
    assert_eq!(order(dine_in).unwrap().table_number, Some(12));

    let mut takeaway_with_table = base();
    takeaway_with_table["table_number"] = json!(4);
    assert_eq!(
        order(takeaway_with_table).unwrap_err(),
        OrderError::Unprocessable("Pesanan bawa pulang tidak memakai nomor meja.".into())
    );
}

#[test]
fn enforces_idempotency_key_shape() {
    for key in [
        json!("short"),
        json!("a".repeat(129)),
        json!("bad key with spaces"),
        json!(42),
        json!(null),
    ] {
        let mut value = base();
        value["idempotency_key"] = key;
        assert_eq!(
            order(value).unwrap_err(),
            OrderError::Unprocessable("Kunci idempotensi tidak valid.".into())
        );
    }
}

#[test]
fn enforces_item_count_and_shape() {
    let mut empty = base();
    empty["items"] = json!([]);
    assert_eq!(
        order(empty).unwrap_err(),
        OrderError::Unprocessable("Pesanan harus berisi 1–30 baris.".into())
    );

    let mut too_many = base();
    too_many["items"] = json!(
        (0..31)
            .map(|index| json!({"id": format!("item-{index}"), "quantity": 1}))
            .collect::<Vec<_>>()
    );
    assert_eq!(
        order(too_many).unwrap_err(),
        OrderError::Unprocessable("Pesanan harus berisi 1–30 baris.".into())
    );

    let mut not_a_list = base();
    not_a_list["items"] = json!({"id": "kopi-susu", "quantity": 1});
    assert_eq!(
        order(not_a_list).unwrap_err(),
        OrderError::Unprocessable("Pesanan harus berisi 1–30 baris.".into())
    );
}

#[test]
fn rejects_duplicate_ids_and_out_of_range_quantities() {
    let mut duplicate = base();
    duplicate["items"] = json!([
        {"id": "kopi-susu", "quantity": 1},
        {"id": "kopi-susu", "quantity": 2},
    ]);
    assert_eq!(
        order(duplicate).unwrap_err(),
        OrderError::Unprocessable(
            "Item atau jumlah tidak valid; jumlah harus 1–20, tanpa duplikat.".into()
        )
    );

    for quantity in [json!(0), json!(21), json!("2"), json!(2.5), json!(-1)] {
        let mut value = base();
        value["items"] = json!([{"id": "kopi-susu", "quantity": quantity}]);
        assert_eq!(
            order(value).unwrap_err(),
            OrderError::Unprocessable(
                "Item atau jumlah tidak valid; jumlah harus 1–20, tanpa duplikat.".into()
            )
        );
    }

    for id in [
        json!(""),
        json!("a".repeat(65)),
        json!("id with space"),
        json!(3),
    ] {
        let mut value = base();
        value["items"] = json!([{"id": id, "quantity": 1}]);
        assert_eq!(
            order(value).unwrap_err(),
            OrderError::Unprocessable(
                "Item atau jumlah tidak valid; jumlah harus 1–20, tanpa duplikat.".into()
            )
        );
    }

    let mut missing_quantity = base();
    missing_quantity["items"] = json!([{"id": "kopi-susu"}]);
    assert_eq!(
        order(missing_quantity).unwrap_err(),
        OrderError::Unprocessable(
            "Item atau jumlah tidak valid; jumlah harus 1–20, tanpa duplikat.".into()
        )
    );
}

#[test]
fn takeaway_rejects_any_table_with_the_php_message() {
    for table in [json!(4), json!(0), json!(51), json!("3"), json!(3.5)] {
        let mut value = base();
        value["table_number"] = table;
        assert_eq!(
            order(value).unwrap_err(),
            OrderError::Unprocessable("Pesanan bawa pulang tidak memakai nomor meja.".into())
        );
    }
}

#[test]
fn non_object_items_use_the_php_message() {
    for item in [json!("x"), json!(null), json!(7)] {
        let mut value = base();
        value["items"] = json!([item]);
        assert_eq!(
            order(value).unwrap_err(),
            OrderError::Unprocessable("Item tidak valid.".into())
        );
    }
}

#[test]
fn canonical_request_sorts_items_and_ignores_input_order() {
    let mut first = base();
    first["items"] = json!([
        {"id": "teh-manis", "quantity": 1},
        {"id": "kopi-susu", "quantity": 3},
    ]);
    let mut second = base();
    second["items"] = json!([
        {"id": "kopi-susu", "quantity": 3},
        {"id": "teh-manis", "quantity": 1},
    ]);

    let a = canonical_request(&order(first).unwrap());
    let b = canonical_request(&order(second).unwrap());
    assert_eq!(a, b);
    assert!(a.find("kopi-susu").unwrap() < a.find("teh-manis").unwrap());
    assert!(a.contains("\"customer_name\":\"Sari\""));
}

#[test]
fn tax_matches_the_retained_php_rounding() {
    assert_eq!(tax_for(0), 0);
    assert_eq!(tax_for(1_000), 100);
    assert_eq!(tax_for(1_005), 101);
    assert_eq!(tax_for(1_004), 100);
    assert_eq!(tax_for(12_345), 1_235);
}
