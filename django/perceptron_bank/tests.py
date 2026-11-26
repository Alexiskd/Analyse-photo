import json

import numpy as np
from django.core.management import call_command
from django.test import Client, TestCase

from perceptron_bank.models import Perceptron, Weight
from perceptron_bank.training import load_matrix, train_bank


class PerceptronBankTests(TestCase):
    def setUp(self):
        call_command("seed_perceptrons", count=8, dim=4)

    def test_seed_stores_every_parameter_in_db(self):
        self.assertEqual(Perceptron.objects.count(), 8)
        self.assertEqual(Weight.objects.count(), 8 * (4 + 1))
        p = Perceptron.objects.get(index=0)
        self.assertEqual(p.weights.count(), 5)

    def test_train_decreases_loss_and_predicts(self):
        rng = np.random.default_rng(1)
        X = np.vstack([rng.normal(2.0, 0.3, (20, 4)), rng.normal(-2.0, 0.3, (20, 4))])
        y = np.array([0] * 20 + [1] * 20)
        history = train_bank(X, y, epochs=300, lr=0.5, log_every=0)
        self.assertLess(history[-1], history[0])
        perceptrons, W, b = load_matrix()
        scores = W @ X[0] + b
        self.assertGreater(scores[0], scores[1])
        r = Client().post(
            "/api/predict/",
            data=json.dumps({"features": X[0].tolist(), "topk": 2}),
            content_type="application/json",
        )
        self.assertEqual(r.status_code, 200)
        results = r.json()["results"]
        self.assertEqual(len(results), 2)
        self.assertEqual(results[0]["index"], 0)

    def test_bank_info(self):
        r = Client().get("/api/bank/")
        self.assertEqual(r.status_code, 200)
        body = r.json()
        self.assertEqual(body["count"], 8)
        self.assertEqual(body["dim"], 4)
        self.assertEqual(body["paramsInDb"], 40)

    def test_predict_rejects_bad_dimension(self):
        r = Client().post(
            "/api/predict/",
            data=json.dumps({"features": [1.0, 2.0]}),
            content_type="application/json",
        )
        self.assertEqual(r.status_code, 400)
