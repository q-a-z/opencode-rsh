use serde_json::{Value, json};

#[derive(Clone, Debug, PartialEq)]
pub struct Profile {
    pub id: String,
    pub name: String,
    pub temperature: f64,
    pub top_p: f64,
}

impl Profile {
    fn from_json(value: &Value) -> Option<Self> {
        let id = value["id"].as_str()?.trim();
        let name = value["name"].as_str()?.trim();
        let temperature = value["temperature"].as_f64()?;
        let top_p = value["topP"].as_f64()?;
        if id.is_empty() || name.is_empty() || !(0.0..=2.0).contains(&temperature) || !(0.0..=1.0).contains(&top_p) {
            return None;
        }
        Some(Self { id: id.into(), name: name.into(), temperature, top_p })
    }

    pub(crate) fn to_json(&self) -> Value {
        json!({ "id": self.id, "name": self.name, "temperature": self.temperature, "topP": self.top_p })
    }
}

pub(crate) fn stored(value: &Value) -> Vec<Profile> {
    value.as_array().into_iter().flatten().filter_map(Profile::from_json).collect()
}
