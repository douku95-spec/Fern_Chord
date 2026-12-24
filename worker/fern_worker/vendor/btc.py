"""BTC, the Bi-directional Transformer for Chord recognition (Park et al., ISMIR 2019).

Taken from https://github.com/jayg996/BTC-ISMIR19 at commit 2682317 (MIT, see BTC_LICENSE).
Only the inference path is kept. The arithmetic and the parameter names are the authors';
masks are built once, and dropout and the training loss are left out.
"""

import math

import numpy as np
import torch
import torch.nn as nn

TIMESTEP = 108
FEATURES = 144
HIDDEN = 128
HEADS = 4
LAYERS = 8
CHORDS = 170

ROOTS = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]
QUALITIES = ["min", "maj", "dim", "aug", "min6", "maj6", "min7", "minmaj7", "maj7", "7", "dim7", "hdim7", "sus2", "sus4"]


def label(index: int) -> str:
    """The authors' label, with the major triad written C:maj where they write a bare C."""
    if index == 169:
        return "N"
    if index == 168:
        return "X"
    return f"{ROOTS[index // 14]}:{QUALITIES[index % 14]}"


def _timing_signal(length: int, channels: int) -> torch.Tensor:
    position = np.arange(length)
    n = channels // 2
    step = math.log(1.0e4) / (float(n) - 1)
    inverse = np.exp(np.arange(n).astype(float) * -step)
    scaled = position[:, None] * inverse[None, :]
    return torch.from_numpy(np.concatenate([np.sin(scaled), np.cos(scaled)], axis=1)[None]).float()


class LayerNorm(nn.Module):
    def __init__(self, features: int, eps: float = 1e-6):
        super().__init__()
        self.gamma = nn.Parameter(torch.ones(features))
        self.beta = nn.Parameter(torch.zeros(features))
        self.eps = eps

    def forward(self, x):
        return self.gamma * (x - x.mean(-1, keepdim=True)) / (x.std(-1, keepdim=True) + self.eps) + self.beta


class MultiHeadAttention(nn.Module):
    def __init__(self, mask: torch.Tensor):
        super().__init__()
        self.register_buffer("bias_mask", mask, persistent=False)
        self.query_linear = nn.Linear(HIDDEN, HIDDEN, bias=False)
        self.key_linear = nn.Linear(HIDDEN, HIDDEN, bias=False)
        self.value_linear = nn.Linear(HIDDEN, HIDDEN, bias=False)
        self.output_linear = nn.Linear(HIDDEN, HIDDEN, bias=False)

    def forward(self, x):
        b, t, _ = x.shape
        q, k, v = (f(x).view(b, t, HEADS, -1).transpose(1, 2) for f in (self.query_linear, self.key_linear, self.value_linear))
        scores = (q * (HIDDEN // HEADS) ** -0.5) @ k.transpose(2, 3) + self.bias_mask
        return self.output_linear((scores.softmax(-1) @ v).transpose(1, 2).reshape(b, t, HIDDEN))


class Conv(nn.Module):
    def __init__(self):
        super().__init__()
        self.conv = nn.Conv1d(HIDDEN, HIDDEN, kernel_size=3, padding=1)

    def forward(self, x):
        return self.conv(x.transpose(1, 2)).transpose(1, 2)


class FeedForward(nn.Module):
    def __init__(self):
        super().__init__()
        self.layers = nn.ModuleList([Conv(), Conv()])

    def forward(self, x):
        for layer in self.layers:
            x = layer(x).relu()
        return x


class AttentionBlock(nn.Module):
    def __init__(self, mask):
        super().__init__()
        self.multi_head_attention = MultiHeadAttention(mask)
        self.positionwise_convolution = FeedForward()
        self.layer_norm_mha = LayerNorm(HIDDEN)
        self.layer_norm_ffn = LayerNorm(HIDDEN)

    def forward(self, x):
        x = x + self.multi_head_attention(self.layer_norm_mha(x))
        return x + self.positionwise_convolution(self.layer_norm_ffn(x))


class BiDirectionalLayer(nn.Module):
    def __init__(self):
        super().__init__()
        future = torch.triu(torch.full((TIMESTEP, TIMESTEP), -torch.inf), 1)[None, None]
        self.attn_block = AttentionBlock(future)
        self.backward_attn_block = AttentionBlock(future.transpose(2, 3))
        self.linear = nn.Linear(HIDDEN * 2, HIDDEN)

    def forward(self, x):
        return self.linear(torch.cat((self.attn_block(x), self.backward_attn_block(x)), dim=2))


class Encoder(nn.Module):
    def __init__(self):
        super().__init__()
        self.register_buffer("timing_signal", _timing_signal(TIMESTEP, HIDDEN), persistent=False)
        self.embedding_proj = nn.Linear(FEATURES, HIDDEN, bias=False)
        self.self_attn_layers = nn.Sequential(*[BiDirectionalLayer() for _ in range(LAYERS)])
        self.layer_norm = LayerNorm(HIDDEN)

    def forward(self, x):
        return self.layer_norm(self.self_attn_layers(self.embedding_proj(x) + self.timing_signal))


class Output(nn.Module):
    def __init__(self):
        super().__init__()
        self.output_projection = nn.Linear(HIDDEN, CHORDS)

    def forward(self, x):
        return self.output_projection(x).softmax(-1)


class BTC(nn.Module):
    """Takes (batch, 108 frames, 144 bins); gives chord probabilities per frame."""

    def __init__(self):
        super().__init__()
        self.self_attn_layers = Encoder()
        self.output_layer = Output()

    def forward(self, x):
        return self.output_layer(self.self_attn_layers(x))
