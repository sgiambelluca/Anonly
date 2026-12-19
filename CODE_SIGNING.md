# Code signing policy

> **Status: Windows releases are not Authenticode-signed.** The project
> applied to the SignPath Foundation open source program on 2026-10-02 and the
> application was declined. There is no other free way to obtain an
> Authenticode certificate, and the project does not spend money on
> distribution, so Windows shows every release as coming from an unknown
> publisher. This page describes how releases are built and how to verify
> them without that signature.

## What Anonly is

Anonly is an [MIT-licensed](./LICENSE) desktop application that processes
PDFs, Word documents, Excel workbooks, PowerPoint presentations and images
**on the user's computer**. Users review the personal data it finds and
choose replacements before exporting a PDF/A or, for compatible Word
documents, an editable Word copy. The [README](./README.md#anonly-english)
covers supported formats and limitations.

## How releases are built

Every published artifact is built from this repository by the release
workflow ([`.github/workflows/release.yml`](./.github/workflows/release.yml)):

- The Windows installer (`Anonly-Setup-<version>.exe`, NSIS) and the
  application files it installs.
- The macOS application.

Official installers are built on GitHub-hosted runners. Publishing requires
a version tag on a commit on `main` that passed CI. The tag must match the
version in `apps/desktop-shell/package.json`. Maintainers can also run the
workflow manually on `main` or `develop` to test the installers without
creating a release.

The installer includes Electron, Tesseract, PDF.js, ONNX Runtime, a
BERT-based named entity model and a custom WebAssembly build of LibreOffice
for local Office conversion. Users do not need a separate Office installation.

[`NOTICE`](./NOTICE) and the app's _Acerca de_ (About) dialog list the main
components and their licenses. The installer includes third-party license
texts in `resources/renderer/licenses/THIRD_PARTY_LICENSES.txt`. The
first-name lexicon is credited under CC-BY-2.5-AR in `NOTICE` and in the app.

## What is and is not signed

|                                   | Signature                          | What it covers                                |
| --------------------------------- | ---------------------------------- | --------------------------------------------- |
| Windows installer and application | None (no Authenticode)             | —                                             |
| macOS application                 | Ad-hoc, not notarized              | Nothing a user can verify against an identity |
| Updates, Windows and macOS        | Ed25519, with a key of the project | Each update, before it is installed           |

The Ed25519 check runs inside the app. On Windows the signature also binds the
version, the file name and the SHA-512 of the installer. It protects updates,
not the first installation: the first time, there is no installed app to
verify anything.

The risks this leaves open are listed in
[`docs/architecture/08_Security_Model.md`](./docs/architecture/08_Security_Model.md)
§2.3.

## Team roles

Anonly is maintained by a single person, who holds every role:

- **Committers and reviewers:** [Santino Giambelluca](https://github.com/sgiambelluca)
- **Releases:** [Santino Giambelluca](https://github.com/sgiambelluca) creates the version tags and publishes each release

Contributions from anyone else arrive as pull requests and are reviewed by the
maintainer before they are merged. The maintainer may authorize AI coding assistants to prepare changes,
run tests, review code and push commits to a pull request. The maintainer
controls merges and publication.

## Privacy policy

Anonly never sends the content, name or metadata of a document anywhere. Its
only network connection asks GitHub Releases whether a new version exists and
downloads it. The full policy is in [`PRIVACY.md`](./PRIVACY.md).

## Verifying a download

There is no publisher signature to check, so use the two things every release
does publish:

- **Checksum:** `SHA256SUMS.txt` has the SHA-256 of each file.
- **Provenance:** every installer has a build attestation that ties it to the
  commit and workflow run that produced it:

  ```bash
  gh attestation verify <installer> --repo sgiambelluca/Anonly
  ```

Download installers only from the
[GitHub releases](https://github.com/sgiambelluca/Anonly/releases) of this
repository. No release of Anonly carries a publisher signature (Authenticode
or Apple Developer ID); treat a file that does as not coming from this
project.

## Uninstalling

Windows: _Settings → Apps → Installed apps → Anonly → Uninstall_.
How to remove the settings left in your user profile is explained in
[`PRIVACY.md`](./PRIVACY.md#qué-queda-en-tu-computadora).

## Reporting a problem

Report vulnerabilities, or a file you believe did not come from this project,
through
[GitHub's private vulnerability reporting](https://github.com/sgiambelluca/Anonly/security/advisories/new)
(see [`SECURITY.md`](./SECURITY.md)).
