use std::path::Path;
use tokenizers::{Tokenizer, TruncationParams};

pub struct Embedder {
    tokenizer: Tokenizer,
    session: ort::session::Session,
    token_types: bool,
}

impl Embedder {
    pub fn open(dir: &Path) -> Result<Self, Box<dyn std::error::Error + Send + Sync>> {
        let mut tokenizer = Tokenizer::from_file(dir.join("tokenizer.json"))?;
        tokenizer.with_truncation(Some(TruncationParams {
            max_length: 128,
            ..Default::default()
        }))?;
        let environment = ort::init().with_name("opencode-rsh-memory").build()?;
        let session = ort::session::Session::builder(&environment)?
            .with_auto_device(ort::session::builder::AutoDevicePolicy::PreferCPU)
            .map_err(|error| error.to_string())?
            .with_intra_threads(2)
            .map_err(|error| error.to_string())?
            .commit_from_file(dir.join("model_int8.onnx"))?;
        let token_types = session
            .inputs()
            .iter()
            .any(|input| input.name() == "token_type_ids");
        Ok(Self {
            tokenizer,
            session,
            token_types,
        })
    }

    pub fn encode(
        &mut self,
        text: &str,
    ) -> Result<Vec<f32>, Box<dyn std::error::Error + Send + Sync>> {
        let encoding = self.tokenizer.encode(text, true)?;
        let ids: Vec<_> = encoding.get_ids().iter().map(|&id| i64::from(id)).collect();
        let mask: Vec<_> = encoding
            .get_attention_mask()
            .iter()
            .map(|&id| i64::from(id))
            .collect();
        let len = ids.len();
        let tokens = ort::value::Tensor::from_array(([1, len], ids))?;
        let attention = ort::value::Tensor::from_array(([1, len], mask.clone()))?;
        let outputs = if self.token_types {
            let types = ort::value::Tensor::from_array(([1, len], vec![0i64; len]))?;
            self.session.run(ort::inputs!["input_ids" => tokens, "attention_mask" => attention, "token_type_ids" => types])?
        } else {
            self.session
                .run(ort::inputs!["input_ids" => tokens, "attention_mask" => attention])?
        };
        let (_, value) = outputs
            .iter()
            .next()
            .ok_or("ONNX model returned no output")?;
        let (shape, data) = value.try_extract_tensor::<f32>()?;
        match &shape[..] {
            [1, 384] => Ok(data.to_vec()),
            [1, count, 384] if *count as usize == len => {
                let mut pooled = vec![0.0; 384];
                for (token, keep) in data.chunks_exact(384).zip(mask) {
                    if keep != 0 {
                        for (output, input) in pooled.iter_mut().zip(token) {
                            *output += input;
                        }
                    }
                }
                Ok(pooled)
            }
            _ => Err("unexpected ONNX output shape".into()),
        }
    }
}
