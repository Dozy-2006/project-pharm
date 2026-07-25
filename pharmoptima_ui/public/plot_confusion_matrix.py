# plot_confusion_matrix.py
import argparse
import httpx
import matplotlib.pyplot as plt
import numpy as np

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--url", default="http://localhost:8000/api/returns/confusion-matrix?lookback_days=180")
    args = ap.parse_args()

    data = httpx.get(args.url, timeout=60.0).json()
    tp, fp, fn, tn = data["tp"], data["fp"], data["fn"], data["tn"]

    cm = np.array([[tn, fp],
                   [fn, tp]], dtype=int)

    fig, ax = plt.subplots(figsize=(5.5, 4.5))
    im = ax.imshow(cm, cmap="Blues")

    ax.set_xticks([0, 1], labels=["Pred: Negative", "Pred: Positive"])
    ax.set_yticks([0, 1], labels=["Actual: Negative", "Actual: Positive"])
    ax.set_title(f"DROP Confusion Matrix\nPrecision={data['precision']}% Recall={data['recall']}% F1={data['f1']}%")

    for (i, j), v in np.ndenumerate(cm):
        ax.text(j, i, str(v), ha="center", va="center", color="black", fontweight="bold")

    fig.colorbar(im, ax=ax, fraction=0.046, pad=0.04)
    plt.tight_layout()
    plt.show()

if __name__ == "__main__":
    main()
