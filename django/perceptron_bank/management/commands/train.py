from django.core.management.base import BaseCommand, CommandError

from perceptron_bank.training import load_dataset, load_matrix, train_bank


class Command(BaseCommand):
    help = "Descente de gradient (batch, vectorisée numpy) sur un dataset local (.npz : X,y / .csv : label,features…). Les poids sont lus puis réécrits en base."

    def add_arguments(self, parser):
        parser.add_argument("--data", required=True, help="Chemin du dataset (.npz ou .csv)")
        parser.add_argument("--epochs", type=int, default=200)
        parser.add_argument("--lr", type=float, default=0.5)
        parser.add_argument("--lr-decay", type=float, default=1.0)
        parser.add_argument("--log-every", type=int, default=20)

    def handle(self, *args, **opts):
        perceptrons, _, _ = load_matrix()
        if not perceptrons:
            raise CommandError("Banque vide : lancez d'abord `python manage.py seed_perceptrons`.")
        X, y = load_dataset(opts["data"], perceptrons)
        self.stdout.write(f"dataset : {X.shape[0]} échantillons × {X.shape[1]} features, {len(set(y.tolist()))} classes")
        history = train_bank(
            X,
            y,
            epochs=opts["epochs"],
            lr=opts["lr"],
            lr_decay=opts["lr_decay"],
            log_every=opts["log_every"],
            stdout=self.stdout,
        )
        self.stdout.write(self.style.SUCCESS(f"loss : {history[0]:.6f} → {history[-1]:.6f} ({len(history)} époques), paramètres réécrits en base."))
