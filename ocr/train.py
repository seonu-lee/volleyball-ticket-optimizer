"""숫자 분류기 학습 (scikit-learn MLP). 결과 가중치를 앱에서 쓰도록 JSON으로 내보낸다."""
import json, time
import numpy as np
from sklearn.neural_network import MLPClassifier
from synth import make_dataset

t = time.time()
X, y = make_dataset(n_per_digit=3000, seed=0)
Xv, yv = make_dataset(n_per_digit=300, seed=1)
print('data', X.shape, round(time.time() - t, 1), 's')
clf = MLPClassifier(hidden_layer_sizes=(96,), activation='relu', alpha=1e-4, batch_size=256,
                    learning_rate_init=2e-3, max_iter=40, early_stopping=True, random_state=0)
clf.fit(X, y)
print('synthetic val acc', (clf.predict(Xv) == yv).mean())
# 앱용 가중치: float32를 이어 붙여 base64로 (W1 384x96, b1 96, W2 96x10, b2 10, 행 우선)
import base64
parts = [clf.coefs_[0], clf.intercepts_[0], clf.coefs_[1], clf.intercepts_[1]]
buf = np.concatenate([p.astype(np.float32).ravel() for p in parts]).tobytes()
json.dump({'shape': [384, 96, 10], 'input': [24, 16], 'b64': base64.b64encode(buf).decode()}, open('digits_mlp.json', 'w'))
import pickle; pickle.dump(clf, open('/home/claude/ocrwork/clf.pkl', 'wb'))
