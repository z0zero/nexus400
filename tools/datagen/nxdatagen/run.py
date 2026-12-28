"""Generates one data set into a folder."""
from .bank import Bank, Defect
from .batches import Batches
from .closing import Closing, seed_balances_agree
from .contract import DEFAULT_CONTRACTS, Contract
from .output import Output
from .play import History
from .population import Population
from .services import Services
from .traffic import Traffic
from .treasury import Treasury


def generate(profile, folder, contracts=DEFAULT_CONTRACTS, report=lambda text: None):
    """Writes the CSV files and manifest.json. Returns the manifest."""
    contract = Contract(contracts)
    population = Population(contract, profile)
    output = Output(folder)
    bank = Bank(contract, population, output)
    batches = Batches(bank, population)
    services = Services(bank, batches, population.stream("outside names"))
    traffic = Traffic(services, population, population.stream("traffic"))
    history = History(services, population, traffic, Treasury(services, profile, population.stream("treasury")), profile)
    history.play(report)
    if not seed_balances_agree(bank, contract, history.seed_accounts):
        raise Defect("The accounts of the core seed do not end with the balances of the core seed")
    closing = Closing(bank, services, population, history, profile)
    closing.write()
    manifest = closing.manifest(output.close())
    output.write_manifest(manifest)
    return manifest
