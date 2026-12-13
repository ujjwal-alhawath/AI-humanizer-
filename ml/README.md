# Humanize AI — ML & Fine-Tuning Workspace (Future Phase)

This directory is reserved for future custom model development and fine-tuning pipelines.

## Planned Stack (Not Started Yet)
- **Language:** Python 3.11+
- **Frameworks:** PyTorch, Hugging Face (`transformers`, `datasets`, `peft`, `bitsandbytes`, `trl`)
- **Technique:** QLoRA fine-tuning for natural, meaning-preserving text humanization
- **Target Hosting:** AWS GPU instances / dedicated inference service behind `backend/src/services/ai/`

> **Phase 1 Status:** Model training has intentionally **not** been started yet. The backend AI service uses a modular provider interface so external LLM APIs can be swapped for a self-hosted fine-tuned model in a later phase without changing frontend or API contracts.
