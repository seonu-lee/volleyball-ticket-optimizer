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
w = {'in': [24, 16], 'layers': [{'W': c.T.round(5).tolist(), 'b': b.round(5).tolist()} for c, b in zip(clf.coefs_, clf.intercepts_)]}
json.dump(w, open('digits_mlp.json', 'w'))
import pickle; pickle.dump(clf, open('/home/claude/ocrwork/clf.pkl', 'wb'))
