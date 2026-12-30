"""Copy synthetic-test evidence for upload, redacting authentication material.

Uses Python's standard library only. Retry traces retain actions, DOM snapshots,
and network timing; screenshot masking happens in artifactTest.ts. Trace filmstrip
screenshots and source embedding are disabled in playwright.config.ts.
"""

import base64
import io
import json
from pathlib import Path
import re
import sys
import zipfile

MASK = "[redacted]"
SENSITIVE = re.compile(
    r"^(?:password|pin|access_token|refresh_token|secret_key|jwt_secret|"
    r"authorization|apikey|api_key|cookie|set-cookie|username|one_time_password)$",
    re.I,
)
OTP = re.compile(r"\b[a-z]+-\d{4}-[a-z]+\b")
TOKEN = re.compile(r"\b(?:sb_secret_[A-Za-z0-9_-]+|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)\b")
EMBEDDED_ZIP = re.compile(r"data:application/zip;base64,([A-Za-z0-9+/=]+)")
SECRETS = set()


def remember(value):
    if isinstance(value, str) and len(value) >= 8 and value != MASK:
        SECRETS.add(value)


def clean_string(value):
    for secret in sorted(SECRETS, key=len, reverse=True):
        value = value.replace(secret, MASK)
    return TOKEN.sub(MASK, OTP.sub(MASK, value))


def scrub(value):
    if isinstance(value, dict):
        for key, item in value.items():
            if SENSITIVE.fullmatch(key):
                remember(item)
        out = {k: MASK if SENSITIVE.fullmatch(k) else scrub(v) for k, v in value.items()}
        if SENSITIVE.fullmatch(str(value.get("name", ""))) and "value" in value:
            remember(value["value"])
            out["value"] = MASK
        # Browser actions record field values separately from the field selector.
        params = value.get("params")
        if isinstance(params, dict) and re.search(
            r"password|pin-field|\bpin\b", str(params.get("selector", "")), re.I
        ):
            remember(params.get("value"))
            remember(params.get("text"))
            out["params"] = {k: MASK if k in ("value", "text") else scrub(v) for k, v in params.items()}
        return out
    if isinstance(value, list):
        # Playwright's DOM snapshot format: [tag, attributes, ...children].
        if len(value) >= 2 and isinstance(value[0], str) and isinstance(value[1], dict):
            attrs = value[1]
            if str(attrs.get("type", "")).lower() == "password":
                return [value[0], {**scrub(attrs), "value": MASK}, *[scrub(v) for v in value[2:]]]
        return [scrub(v) for v in value]
    if isinstance(value, str):
        try:
            nested = json.loads(value)
        except (ValueError, RecursionError):
            return clean_string(value)
        if isinstance(nested, (dict, list)):
            return json.dumps(scrub(nested), ensure_ascii=False, separators=(",", ":"))
        return clean_string(value)
    return value


def clean_bytes(data):
    if zipfile.is_zipfile(io.BytesIO(data)):
        output = io.BytesIO()
        with zipfile.ZipFile(io.BytesIO(data)) as source, zipfile.ZipFile(output, "w") as target:
            for entry in source.infolist():
                target.writestr(entry, clean_bytes(source.read(entry.filename)))
        return output.getvalue()
    try:
        text = data.decode("utf-8")
    except UnicodeDecodeError:
        return data
    text = EMBEDDED_ZIP.sub(
        lambda m: "data:application/zip;base64," + base64.b64encode(clean_bytes(base64.b64decode(m[1]))).decode(),
        text,
    )
    try:
        return json.dumps(scrub(json.loads(text)), ensure_ascii=False).encode()
    except ValueError:
        pass
    lines = []
    for line in text.splitlines(keepends=True):
        try:
            lines.append(json.dumps(scrub(json.loads(line)), ensure_ascii=False) + "\n")
        except ValueError:
            lines.append(clean_string(line))
    return "".join(lines).encode()


def main():
    destination = Path(".ci-artifacts")
    if destination.exists():
        raise SystemExit("Artifact destination already exists; refusing to reuse unsanitized evidence")
    evidence = []
    for name in sys.argv[1:]:
        source = Path(name)
        if source.name not in ("playwright-report", "test-results") or source.is_symlink():
            raise SystemExit("Only Playwright evidence directories may be copied")
        for path in source.rglob("*"):
            if path.is_symlink():
                raise SystemExit("Refusing an evidence symlink")
            if not path.is_file():
                continue
            evidence.append((source, path))
    # Discover credentials in network/action records before rewriting any other
    # file: a password may also appear in an earlier action log or report error.
    for _, path in evidence:
        clean_bytes(path.read_bytes())
    for source, path in evidence:
            output = destination / source.name / path.relative_to(source)
            output.parent.mkdir(parents=True, exist_ok=True)
            output.write_bytes(clean_bytes(path.read_bytes()))
    print("Prepared redacted Playwright reports, screenshots, contexts and retry traces")


if __name__ == "__main__":
    main()
