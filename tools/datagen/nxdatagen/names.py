"""Names that cannot be mistaken for people or companies.

A name joins two Indonesian words for plants and for landscape or stone with the marker SYN and the digits of the CIF number, for
example "Rotan Basalt SYN1000008". Companies start with "Contoh", which means example. The words are not given names or surnames,
and the number makes every name unique.
"""

FIRST = ["Akasia", "Alang", "Anggrek", "Aren", "Asam", "Bambu", "Bayam", "Beringin", "Cabai", "Cemara", "Cengkeh", "Duku", "Durian",
         "Gaharu", "Gambir", "Jagung", "Jahe", "Jambu", "Jarak", "Kacang", "Kapas", "Kapuk", "Kelapa", "Kemiri", "Kencur", "Ketapang",
         "Kopi", "Kunyit", "Lada", "Lengkuas", "Lontar", "Mangga", "Manggis", "Nanas", "Nipah", "Pala", "Pandan", "Pisang", "Rotan",
         "Rumbia", "Sagu", "Salak", "Sawo", "Selasih", "Serai", "Talas", "Tebu", "Terong", "Trembesi", "Waru"]
SECOND = ["Air", "Bukit", "Basalt", "Danau", "Delta", "Gambut", "Granit", "Hujan", "Hulu", "Hutan", "Kabut", "Kapur", "Karang",
          "Kawah", "Kerikil", "Kuarsa", "Ladang", "Lempung", "Lereng", "Marmer", "Muara", "Ombak", "Padas", "Padang", "Palung", "Pantai",
          "Pasir", "Pesisir", "Rawa", "Sabana", "Selat", "Tambak", "Tebing", "Teluk", "Tepian", "Terumbu", "Telaga", "Tembaga", "Zamrud"]
BANKS = ["Bank Contoh Satu (synthetic)", "Bank Contoh Dua (synthetic)", "Bank Contoh Tiga (synthetic)", "Bank Contoh Empat (synthetic)"]


def pair(stream):
    return f"{stream.pick(FIRST)} {stream.pick(SECOND)}"


def customer_name(stream, cif_no, corporate):
    name = f"{pair(stream)} SYN{int(cif_no)}"
    return f"Contoh {name}" if corporate else name


def outside_name(stream):
    """The other side of a payment, a customer of a bank that does not exist."""
    return f"{pair(stream)} (synthetic)"
