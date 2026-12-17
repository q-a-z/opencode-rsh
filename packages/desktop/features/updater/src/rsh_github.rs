//! RSH publishes signed macOS ZIPs directly as GitHub release assets.

use rune_update::feed::{CheckCtx, Feed, FeedCandidate, FeedOutcome};
use rune_update::model::{
    Checksum, DeliveryMode, Payload, PayloadFormat, UpdateError, UpdateErrorKind, UpdateOffer,
};
use serde_json::Value;

const REPOSITORY: &str = "q-a-z/opencode-rsh";
const RELEASES_PAGE: &str = "https://github.com/q-a-z/opencode-rsh/releases/latest";

pub(crate) struct RshGitHubFeed {
    api_url: String,
    download_base: String,
}

impl RshGitHubFeed {
    pub(crate) fn new() -> Self {
        // The existing debug feed override may exercise the RSH adapter against a local server.
        // Release builds always use the public RSH repository for both metadata and downloads.
        if let Some(base) =
            super::config::debug_feed().filter(|url| rune_update::feed::is_loopback_http(url))
        {
            let base = base.trim_end_matches('/');
            return Self {
                api_url: format!("{base}/repos/{REPOSITORY}/releases/latest"),
                download_base: format!("{base}/{REPOSITORY}/releases/download"),
            };
        }
        Self {
            api_url: format!("https://api.github.com/repos/{REPOSITORY}/releases/latest"),
            download_base: format!("https://github.com/{REPOSITORY}/releases/download"),
        }
    }
}

fn numeric_version(value: &str) -> Option<[u32; 3]> {
    let mut parts = value.split('.');
    let mut version = [0; 3];
    for component in &mut version {
        let part = parts.next()?;
        if part.is_empty() || !part.bytes().all(|byte| byte.is_ascii_digit()) {
            return None;
        }
        *component = part.parse().ok()?;
    }
    parts.next().is_none().then_some(version)
}

impl Feed for RshGitHubFeed {
    fn id(&self) -> &str {
        "rsh-github"
    }

    fn check(&self, ctx: &CheckCtx<'_>) -> Result<FeedOutcome, UpdateError> {
        let target_key = ctx.platform.target_key();
        if target_key != "darwin-aarch64" {
            return Ok(FeedOutcome::NoTarget);
        }
        let headers = [
            (
                "Accept".to_owned(),
                "application/vnd.github+json".to_owned(),
            ),
            (
                "User-Agent".to_owned(),
                format!("opencode-rsh/{}", ctx.current_version),
            ),
        ];
        let response = match ctx.fetch_manifest_cached(&self.api_url, &headers) {
            Ok(response) => response,
            Err(error) if matches!(error.kind(), UpdateErrorKind::Io(message) if message.as_ref() == "manifest fetch failed with HTTP status 404") =>
            {
                return Ok(FeedOutcome::UpToDate);
            }
            Err(error) => return Err(error),
        };
        let release: Value = serde_json::from_str(&response.body)
            .map_err(|error| UpdateError::format(format!("invalid RSH GitHub release: {error}")))?;
        if release["draft"].as_bool() != Some(false)
            || release["prerelease"].as_bool() != Some(false)
        {
            return Err(UpdateError::format(
                "RSH GitHub release is not published as stable",
            ));
        }
        let tag = release["tag_name"]
            .as_str()
            .ok_or_else(|| UpdateError::format("RSH GitHub release has no tag"))?;
        let version = tag.strip_prefix('v').unwrap_or(tag);
        let latest = numeric_version(version).ok_or_else(|| {
            UpdateError::format("RSH GitHub release tag is not a numeric version")
        })?;
        let running = numeric_version(ctx.current_version)
            .ok_or_else(|| UpdateError::format("running RSH build is not a numeric version"))?;
        if latest <= running {
            return Ok(if response.from_cache {
                FeedOutcome::NotModified
            } else {
                FeedOutcome::UpToDate
            });
        }

        let name = format!("OpenCode-RSH-{version}-macos-arm64-RSH.zip");
        let asset = release["assets"]
            .as_array()
            .into_iter()
            .flatten()
            .find(|asset| asset["name"].as_str() == Some(name.as_str()))
            .ok_or_else(|| UpdateError::format("RSH GitHub release has no macOS ARM64 ZIP"))?;
        let size = asset["size"]
            .as_u64()
            .filter(|size| *size > 0)
            .ok_or_else(|| UpdateError::format("RSH GitHub ZIP has no positive size"))?;
        let digest = asset["digest"]
            .as_str()
            .and_then(|value| value.strip_prefix("sha256:"))
            .ok_or_else(|| UpdateError::verification("RSH GitHub ZIP has no SHA-256 digest"))?;
        let checksum = Checksum::from_hex_sha256(digest)?;
        let url = format!("{}/{tag}/{name}", self.download_base);
        if asset["browser_download_url"].as_str() != Some(url.as_str()) {
            return Err(UpdateError::verification(
                "RSH GitHub ZIP URL did not match its tag and name",
            ));
        }

        Ok(FeedOutcome::Available(Box::new(FeedCandidate {
            offer: UpdateOffer {
                version: version.to_owned(),
                channel: ctx.build_channel,
                sequence: None,
                notes: None,
                delivery: DeliveryMode::InAppRestart,
                payload: Some(Payload {
                    format: PayloadFormat::Zip,
                    url,
                    size,
                    checksum,
                    signature: None,
                    deltas: Vec::new(),
                }),
            },
            app: "opencode-rsh".to_owned(),
            artifact: "desktop".to_owned(),
            channel: ctx.feed_channel.to_owned(),
            target_key: target_key.to_owned(),
            fallback: None,
            fallback_target_key: None,
            alternate_sha256s: Vec::new(),
            required: false,
            rollout_percent: 100,
        })))
    }

    fn external_artifact_url(&self, _ctx: &CheckCtx<'_>, _target_slug: &str) -> Option<String> {
        Some(RELEASES_PAGE.to_owned())
    }
}
