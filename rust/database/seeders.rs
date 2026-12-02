use laravel::db;
use laravel::db::seeder;
use serde::Deserialize;

#[derive(Deserialize)]
struct MenuSeed {
    id: String,
    name: String,
    description: String,
    category: String,
    price: u32,
    available: bool,
}

#[seeder(default)]
pub async fn database() -> laravel::Result<()> {
    let items: Vec<MenuSeed> = serde_json::from_str(include_str!("../../data/menu.json"))?;

    for item in items {
        let (id, name, description, category, price, available) = (
            item.id,
            item.name,
            item.description,
            item.category,
            item.price,
            item.available,
        );
        db::query!(
            "INSERT INTO menu (id, name, description, category, price, available)
             VALUES ({id}, {name}, {description}, {category}, {price}, {available})
             ON DUPLICATE KEY UPDATE id = id"
        )
        .insert()
        .await?;
    }

    Ok(())
}
